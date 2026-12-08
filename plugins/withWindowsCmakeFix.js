const { withAppBuildGradle, withProjectBuildGradle } = require('@expo/config-plugins');

/**
 * Windows long-path fix for React Native codegen.
 *
 * RN's CMake codegen flattens every source path into the object file name, e.g.
 *   CMakeFiles/react_codegen_rngesturehandler_codegen.dir/
 *   D_/muse-bot/muse-app/node_modules/react-native-gesture-handler/.../<File>.cpp.o
 * In a nested workspace that lands around 330 chars, past the Windows 260 limit,
 * and AGP's bundled Ninja 1.10.2 aborts with:
 *   ninja: error: Stat(...): Filename longer than 260 characters
 *
 * Three settings are applied, each covering a different part of the problem:
 *
 *  1. `version "3.31.4"` — AGP pins the CMake it invokes; 3.31.4 ships Ninja
 *     1.12+, which understands long paths (honouring LongPathsEnabled).
 *     `-Pandroid.cmake.version` is not a real Gradle property, so it has to be
 *     declared here.
 *  2. `buildStagingDirectory` — moves `.cxx` out of android/app and into a
 *     short root, shaving ~45 chars off every generated path.
 *  3. `-DCMAKE_OBJECT_PATH_MAX=120` — makes CMake hash over-long object paths
 *     instead of spelling them out. Must be passed from
 *     `defaultConfig.externalNativeBuild.cmake`; only `version` / `path` /
 *     `buildStagingDirectory` are valid at the module-level block.
 *
 * Note the module-level and defaultConfig-level CMake blocks are different DSL
 * types, so the two insertions are deliberately separate.
 */
const MARKER = '// [withWindowsCmakeFix]';
const ROOT_MARKER = '// [withWindowsCmakeFix:root]';

const CMAKE_VERSION = '3.31.4';
const STAGING_DIR = 'D:/c';
const OBJECT_PATH_MAX = '120';

/**
 * Applies the CMake pin to every library module.
 *
 * Patching only :app is not enough. Autolinked modules such as
 * react-native-nitro-modules run their own CMake setup and keep invoking AGP's
 * bundled CMake 3.22.1 (Ninja 1.10.2), which then dies on the same
 * "manifest 'build.ninja' still dirty after 100 tries" loop while :app itself
 * builds fine on 3.31.4.
 *
 * `withPlugin` defers the assignment until the module's android extension
 * exists, so this works regardless of plugin ordering.
 */
const ROOT_BLOCK = `${ROOT_MARKER}
subprojects { subproject ->
    subproject.pluginManager.withPlugin('com.android.library') {
        subproject.extensions.getByName('android').externalNativeBuild.cmake.version = "${CMAKE_VERSION}"
    }
}`;

/** Module-level block: version + staging directory only. */
const MODULE_BLOCK = `${MARKER}
    externalNativeBuild {
        cmake {
            version "${CMAKE_VERSION}"
            buildStagingDirectory file("${STAGING_DIR}")
        }
    }`;

/** Per-config block: compile arguments. */
const DEFAULT_CONFIG_BLOCK = `${MARKER}
        externalNativeBuild {
            cmake {
                arguments += ["-DCMAKE_OBJECT_PATH_MAX=${OBJECT_PATH_MAX}"]
            }
        }`;

module.exports = function withWindowsCmakeFix(config) {
  // The whole fix targets a Windows-only limit: `D:/c` staging and Ninja's
  // 260-char object paths mean nothing on macOS/Linux/CI, and pinning CMake
  // there would only break builds that work today. Skip cleanly instead.
  if (process.platform !== 'win32') {
    console.log('[withWindowsCmakeFix] not on Windows, skipping');
    return config;
  }

  // Library modules (nitro-modules, skia, …) need the pin too, otherwise they
  // fall back to AGP's CMake 3.22.1 and hit the ninja retry loop alone.
  config = withProjectBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;
    if (contents.includes(ROOT_MARKER)) return mod;
    contents += `\n${ROOT_BLOCK}\n`;
    mod.modResults.contents = contents;
    console.log('[withWindowsCmakeFix] pinned CMake for library subprojects');
    return mod;
  });

  return withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;

    // Idempotent: prebuild may run repeatedly against the same file.
    if (contents.includes(MARKER)) {
      console.log('[withWindowsCmakeFix] already applied, skipping');
      return mod;
    }

    // 1. defaultConfig { ... } — arguments for every ABI and autolinked module.
    //    Anchor on the opening of the app's defaultConfig (the first one after
    //    `android {`), which is where applicationId/minSdkVersion live.
    const defaultConfigRe = /(defaultConfig\s*\{)/;
    if (!defaultConfigRe.test(contents)) {
      throw new Error('[withWindowsCmakeFix] could not find `defaultConfig {` in app/build.gradle');
    }
    contents = contents.replace(defaultConfigRe, `$1\n${DEFAULT_CONFIG_BLOCK}`);

    // 2. android { ... } — pin CMake and relocate the staging directory.
    const androidRe = /(android\s*\{)/;
    if (!androidRe.test(contents)) {
      throw new Error('[withWindowsCmakeFix] could not find `android {` in app/build.gradle');
    }
    contents = contents.replace(androidRe, `$1\n    ${MODULE_BLOCK}`);

    mod.modResults.contents = contents;
    console.log(
      `[withWindowsCmakeFix] pinned CMake ${CMAKE_VERSION}, staging ${STAGING_DIR}, ` +
        `CMAKE_OBJECT_PATH_MAX=${OBJECT_PATH_MAX}`,
    );
    return mod;
  });
};

module.exports.MARKER = MARKER;
module.exports.CMAKE_VERSION = CMAKE_VERSION;
module.exports.STAGING_DIR = STAGING_DIR;
