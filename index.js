// Custom Expo Router entry.
//
// The Android widget task handler must be registered while the JS bundle is
// evaluated: a cold widget update starts the runtime without mounting the React
// tree, so registering from a component effect (the previous approach) is too
// late for that path. `expo-router/entry` still owns the app registration.
import 'expo-router/entry';

import { registerWidgets } from './src/widgets/register';

registerWidgets();
