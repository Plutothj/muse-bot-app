# Model provider settings

The existing Muse interaction and device/cloud specifications remain authoritative.

- Reuse the settings page, model sheet, `useSpecPalette`, typography, radii and button primitives; support light and dark themes.
- Configure in order: supported provider → masked API key → fetched model catalog → validated selection.
- Never imply a guessed model ID is available. Display provider identity and exact returned model IDs.
- Configuration loading only locks configuration controls, never the chat composer.
- Keep the previous active model when discovery or validation fails; show an actionable inline error.
- Clear transient key input when closing or switching providers. Keys are stored encrypted by the authenticated backend, not in the client store.
- Explain that validation makes a small billable request. Check empty, loading, error and successful selection states in both themes.

# Memory planet

- The memory screen opens on a three-dimensional spherical graph rendered with `three` and `@react-three/fiber/native` over Expo GL. Prefer open-source native orbit controls for camera interaction rather than handwritten projection and picking. Nodes come from real cloud facts and profile fields; category links and explicit shared-person links are navigation, not invented semantic relationships.
- Reuse semantic palette, Typography and Radii tokens. Sphere geometry uses a responsive diameter, perspective depth, luminous node cores and subdued relationship lines. Do not replace the graph with a static image.
- Drag rotates, pinch and accessible buttons zoom; tapping a node reveals an editable detail surface. Search and a text-list alternative expose every memory, including beyond the bounded visible graph window.
- No continuous decorative animation or JS render loop. Render the 3D scene on demand during interaction, letting the renderer and native orbit-control library handle camera transforms and hit testing. Large text, keyboard access, screen-reader browsing and reduced-motion users retain the list path.
- Important dates are separate from preferences: person, title, date, calendar convention, recurrence, timezone, source and whether proactive care is allowed. Unclear or lunar dates are visible but never silently treated as Gregorian dates.
- Calendar discovery is opt-in: explain read access, choose a calendar, preview locally, explicitly save an event to cloud memory. Do not create or modify system calendar events as a side effect.
- Capability transparency distinguishes SMS inbox (not implemented), Android notification access, listener connection and recent delivered notification count. No permission dialogs on screen mount; no raw message content in diagnostics.
