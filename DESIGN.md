# Model provider settings

The existing Muse interaction and device/cloud specifications remain authoritative.

- Reuse the settings page, model sheet, `useSpecPalette`, typography, radii and button primitives; support light and dark themes.
- Configure in order: supported provider → masked API key → fetched model catalog → validated selection.
- Never imply a guessed model ID is available. Display provider identity and exact returned model IDs.
- Configuration loading only locks configuration controls, never the chat composer.
- Keep the previous active model when discovery or validation fails; show an actionable inline error.
- Clear transient key input when closing or switching providers. Keys are stored encrypted by the authenticated backend, not in the client store.
- Explain that validation makes a small billable request. Check empty, loading, error and successful selection states in both themes.

# Memory word cloud

- The memory screen opens on a three-dimensional cloud of native text labels from real cloud facts and profile fields. Each word keeps its source record ID and opens that memory's editable details.
- Reuse semantic palette, Typography and Radii tokens. Use the existing Skia worklet matrix helpers for rotation and perspective, with Reanimated native text styles. Depth changes label position, scale and contrast; there is no planet mesh or decorative relationship graph.
- Single-finger dragging rotates and pinching zooms, with no rotation, zoom or reset buttons below the cloud; tapping a word reveals its editable detail surface. Search and the text-list alternative expose every memory, including beyond the bounded cloud window.
- Import the native word-cloud renderer statically, without a native GL prerequisite or production chunk fetch. Slow idle rotation and subtle floating run on the UI thread, pause during touch, while details are open, and in the background. Resume smoothly after gestures. Respect reduced motion; do not drive animation with a JS render loop. Large text, keyboard access and screen-reader browsing retain the list path.
- Important dates are separate from preferences: person, title, date, calendar convention, recurrence, timezone, source and whether proactive care is allowed. Unclear or lunar dates are visible but never silently treated as Gregorian dates.
- Calendar discovery is opt-in: explain read access, choose a calendar, preview locally, explicitly save an event to cloud memory. Do not create or modify system calendar events as a side effect.
- Capability transparency distinguishes SMS inbox (not implemented), Android notification access, listener connection and recent delivered notification count. No permission dialogs on screen mount; no raw message content in diagnostics.
