const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../src/services/chatAttachments.ts');
const loaded = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { module: loaded, exports: loaded.exports, URL });
const { attachmentRequest, uploadedImageUris, equalAttachmentValues, recoverMessageAttachments } = loaded.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('private upload references resolve against backend and use fresh Authorization, never query credentials', () => {
  assert.deepEqual(plain(attachmentRequest('/uploads/photo', 'https://muse.test', 'fresh-token')), {
    uri: 'https://muse.test/uploads/photo', headers: { Authorization: 'Bearer fresh-token' },
  });
  assert.deepEqual(plain(attachmentRequest('https://muse.test/uploads/photo?token=old', 'https://muse.test', 'new')), {
    uri: 'https://muse.test/uploads/photo', headers: { Authorization: 'Bearer new' },
  });
  assert.equal(attachmentRequest('/files/uploads/old/a.jpg', 'https://muse.test/api', 'token').uri,
    'https://muse.test/api/files/uploads/old/a.jpg');
});

test('third party images and device previews never receive API credentials', () => {
  for (const uri of ['https://external.test/uploads/image', 'file:///cache/image.jpg', 'content://image/1', 'blob:https://muse.test/id', 'data:image/png;base64,aGVsbG8=']) {
    assert.deepEqual(plain(attachmentRequest(uri, 'https://muse.test', 'secret')), { uri });
  }
  assert.throws(() => attachmentRequest('javascript:alert(1)', 'https://muse.test', 'secret'));
  assert.throws(() => attachmentRequest('//external.test/uploads/a', 'https://muse.test', 'secret'));
});

test('upload completion replaces picker cache URI with stable cloud reference preserving order', () => {
  const files = [{ kind: 'image', uri: 'file:///cache/a' }, { kind: 'file', uri: 'file:///cache/doc' }, { kind: 'image', uri: 'file:///cache/b' }];
  const uploaded = [{ kind: 'image', uri: 'file:///cache/a', url: '/uploads/id-a' }];
  assert.deepEqual(plain(uploadedImageUris(files, uploaded)), ['/uploads/id-a', 'file:///cache/b']);
  assert.equal(equalAttachmentValues(['file:///cache/a'], ['/uploads/id-a']), false);
  assert.equal(equalAttachmentValues(['/uploads/id-a'], ['/uploads/id-a']), true);
});

test('history repairs old cache-only records without losing local bubble content', () => {
  const existing = { id: 'user-1', role: 'user', content: '看看这个', attachmentNames: ['照片.jpg'], attachmentUris: ['file:///cache/deleted'], deliveryState: 'sent' };
  const incoming = { ...existing, content: 'server context', attachmentUris: ['/uploads/photo'] };
  const repaired = recoverMessageAttachments(existing, incoming);
  assert.equal(repaired.content, existing.content);
  assert.deepEqual(plain(repaired.attachmentUris), ['/uploads/photo']);
  assert.equal(recoverMessageAttachments(repaired, incoming), repaired);
  assert.equal(recoverMessageAttachments(existing, { ...incoming, attachmentUris: undefined }), existing);
});

test('Zustand history merge updates both memory and persisted record, including same-count images', () => {
  const persisted = [];
  const storeModule = { exports: {} };
  const mocks = {
    '@/src/services/choiceCards': { collapseOvertakenChoiceCards: (messages) => messages },
    '@/src/services/agentStatus': { extractEmotionTag: (text) => ({ cleaned: text }) },
    '@/src/services/chatAttachments': loaded.exports,
    '@/src/services/messagePersistence': { persistMessage: (message) => persisted.push(message), persistMessages: (messages) => persisted.push(...messages), removePersistedMessage() {} },
    'react-native-mmkv': { createMMKV: () => ({ getString() {}, set() {}, remove() {} }) },
    'zustand': require('zustand'),
    'zustand/middleware': require('zustand/middleware'),
  };
  const storeFilename = path.resolve(__dirname, '../src/store/useMuseStore.ts');
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(storeFilename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, { module: storeModule, exports: storeModule.exports, console, require(name) {
    assert.ok(name in mocks, `Unexpected dependency ${name}`);
    return mocks[name];
  } });
  const { useMuseStore } = storeModule.exports;
  const message = { id: 'user-image', threadId: 'main', kind: 'text', role: 'user', content: '图片', createdAt: new Date().toISOString(), attachmentUris: ['file:///cache/gone'] };
  useMuseStore.getState().addMessage(message);
  useMuseStore.getState().mergeMessages('main', [{ ...message, attachmentUris: ['/uploads/permanent'] }]);
  assert.deepEqual(plain(useMuseStore.getState().messages[0].attachmentUris), ['/uploads/permanent']);
  assert.deepEqual(plain(persisted.at(-1).attachmentUris), ['/uploads/permanent']);
  assert.equal(useMuseStore.getState().messages.length, 1);
});
