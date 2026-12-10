const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const React = require('react');
const createReconciler = require('react-reconciler');
const { ConcurrentRoot, DefaultEventPriority } = require('react-reconciler/constants');
const THREE = require('three');
const ts = require('typescript');

// Only the native Canvas boundary is substituted. React owns every hook, update,
// commit, effect and cleanup; the published controller and Three.js math are real.
global.IS_REACT_ACT_ENVIRONMENT = true;
const packageRoot = process.env.ORBITCONTROLS_PACKAGE_DIR || path.resolve(path.dirname(require.resolve('r3f-native-orbitcontrols')), '..');

function createHarness(entry, strict) {
  const state = { camera: new THREE.PerspectiveCamera(50, 1, 0.1, 1000), subscribers: new Set(), mounts: 0, invalidations: 0 };
  state.camera.position.set(0, 0, 10);
  state.camera.lookAt(0, 0, 0);
  state.camera.updateMatrixWorld();
  const Context = React.createContext(null);
  const native = {
    invalidate() { state.invalidations++; },
    useThree(selector) { return selector(React.useContext(Context)); },
    useFrame(callback, priority) {
      const canvas = React.useContext(Context);
      const latest = React.useRef(callback);
      React.useLayoutEffect(() => { latest.current = callback; }, [callback]);
      React.useLayoutEffect(() => {
        const subscriber = { priority, update: (...args) => latest.current(...args) };
        canvas.subscribers.add(subscriber);
        canvas.mounts++;
        return () => { canvas.subscribers.delete(subscriber); };
      }, [canvas, priority]);
    },
  };
  const cache = new Map();
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename).exports;
    const loaded = { exports: {} };
    cache.set(filename, loaded);
    const original = fs.readFileSync(filename, 'utf8');
    const code = filename.endsWith('.cjs') ? original : ts.transpileModule(original, {
      fileName: filename,
      compilerOptions: { allowJs: true, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    vm.compileFunction(code, ['exports', 'require', 'module', '__filename', '__dirname'], { filename })(loaded.exports, (name) => {
      if (name === 'react') return React;
      if (name === 'three') return THREE;
      if (name === '@react-three/fiber/native') return native;
      if (name === './Controls') return load(path.join(packageRoot, 'src/Controls.tsx'));
      throw new Error(`Unexpected controller dependency: ${name}`);
    }, loaded, filename, path.dirname(filename));
    return loaded.exports;
  }
  const loaded = load(path.join(packageRoot, entry));
  const useControls = loaded.default || loaded;
  const errors = [];
  let updatePriority = 0;
  const hostContext = {};
  // Null-output host: OrbitControls has no platform view to render.
  const renderer = createReconciler({
    getRootHostContext: () => hostContext,
    getChildHostContext: () => hostContext,
    prepareForCommit: () => null,
    resetAfterCommit() {},
    clearContainer() {},
    supportsMutation: true,
    isPrimaryRenderer: false,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    noTimeout: -1,
    supportsMicrotasks: true,
    scheduleMicrotask: queueMicrotask,
    getCurrentUpdatePriority: () => updatePriority,
    setCurrentUpdatePriority: (priority) => { updatePriority = priority; },
    resolveUpdatePriority: () => DefaultEventPriority,
    maySuspendCommit: () => false,
    NotPendingTransition: null,
    HostTransitionContext: React.createContext(null),
  });
  const captureError = (error) => { errors.push(error); };
  const root = renderer.createContainer({}, ConcurrentRoot, null, strict, null, 'orbit-regression-', captureError, captureError, captureError, null);
  let latest;
  const changes = [0, 0];
  function Parent({ revision }) {
    const [OrbitControls, events] = useControls();
    latest = { OrbitControls, events };
    return React.createElement(Context.Provider, { value: state },
      React.createElement(OrbitControls, { onChange: () => { changes[revision]++; } }));
  }
  async function act(action) {
    await React.act(action);
    if (errors.length) throw new AggregateError(errors.splice(0), 'Real React controller lifecycle failed');
  }
  return {
    state,
    changes,
    get latest() { return latest; },
    act,
    render: (revision) => act(() => { renderer.updateContainer(React.createElement(Parent, { revision }), root, null); }),
    unmount: () => act(() => { renderer.updateContainer(null, root, null); }),
    frame() {
      for (const subscriber of state.subscribers) subscriber.update(state, 1 / 60);
    },
  };
}

function touch(x, y = 100) {
  return { nativeEvent: { pageX: x, pageY: y, timestamp: 1000 + x, touches: [{ pageX: x, pageY: y, timestamp: 1000 + x }] } };
}

for (const entry of ['lib/index.cjs', 'lib/index.esm.js', 'src/index.tsx']) {
  for (const strict of [false, true]) {
    test(`${entry}: React 19${strict ? ' StrictMode' : ''} mount → layout → parent update → drag → unmount`, async () => {
      assert.equal(React.version, '19.3.0');
      const diagnostics = [];
      const originalError = console.error;
      console.error = (...args) => { diagnostics.push(args.map(String).join(' ')); };
      const harness = createHarness(entry, strict);
      try {
        await harness.render(0);
        const component = harness.latest.OrbitControls;
        const mounts = harness.state.mounts;
        assert.equal(harness.state.subscribers.size, 1);
        assert.equal([...harness.state.subscribers][0].priority, -1);
        harness.frame();
        const settledInvalidations = harness.state.invalidations;
        harness.frame();
        assert.equal(harness.state.invalidations, settledInvalidations, 'idle controls must preserve demand-based invalidation');

        await harness.act(() => harness.latest.events.onLayout({ nativeEvent: { layout: { height: 400 } } }));
        assert.equal(harness.latest.OrbitControls, component, 'layout must keep the component type stable');
        await harness.render(1);
        assert.equal(harness.latest.OrbitControls, component, 'parent updates must keep the component type stable');
        assert.equal(harness.state.mounts, mounts, 'layout and parent updates must preserve the frame subscription');

        const before = harness.state.camera.position.clone();
        const previousChanges = harness.changes[0];
        const previousInvalidations = harness.state.invalidations;
        assert.equal(harness.latest.events.onStartShouldSetResponder(touch(100)), true);
        harness.latest.events.onResponderMove(touch(160));
        const afterDrag = harness.state.camera.position.clone();
        assert.ok(afterDrag.distanceTo(before) > 0.001, 'drag must use the nonzero layout height');
        harness.frame();
        assert.ok(harness.state.camera.position.distanceTo(afterDrag) > 0.001, 'frame callback must use the latest controls, including drag damping');
        assert.ok(harness.state.invalidations > previousInvalidations, 'drag must request a demand frame');
        assert.ok(harness.changes[1] > 0, 'the latest onChange callback must receive camera changes');
        assert.equal(harness.changes[0], previousChanges, 'the initial parent callback must not be retained');
        harness.latest.events.onResponderRelease();

        // A second layout must replace callback state without replacing the component.
        await harness.act(() => harness.latest.events.onLayout({ nativeEvent: { layout: { height: 800 } } }));
        assert.equal(harness.latest.OrbitControls, component);
        const beforeResizeDrag = harness.state.camera.position.clone();
        assert.equal(harness.latest.events.onMoveShouldSetResponder(touch(200)), true);
        harness.latest.events.onResponderMove(touch(260));
        const resizedDrag = harness.state.camera.position.clone();
        const firstDistance = afterDrag.distanceTo(before);
        const secondDistance = resizedDrag.distanceTo(beforeResizeDrag);
        assert.ok(secondDistance > firstDistance * 0.4 && secondDistance < firstDistance * 0.6, 'new height must scale drag sensitivity instead of retaining an old closure');
        harness.frame();
        assert.ok(harness.state.camera.position.distanceTo(resizedDrag) > 0.001);
        harness.latest.events.onResponderRelease();
        assert.equal(harness.state.mounts, mounts);
        assert.deepEqual(diagnostics, [], 'React must report no invalid hooks or hook-order changes');
      } finally {
        try {
          await harness.unmount();
          assert.equal(harness.state.subscribers.size, 0, 'unmount must clean up the frame subscription');
        } finally {
          console.error = originalError;
        }
      }
    });
  }
}
