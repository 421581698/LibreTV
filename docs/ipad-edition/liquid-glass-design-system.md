# iPad Edition Liquid Glass Design System

This specification governs the isolated LibreTV iPad Edition product branch.

## Navigation capsule

- Desktop and iPad use a centered top capsule, 360px wide and 45px high. On narrow viewports the width leaves 12px on each side.
- Desktop and iPad show sidebar, home, search, and personal space as icons. The sidebar uses the geometric panel icon.
- The phone dock floats above the bottom safe area at 96% viewport width and 58px high. It shows home, search, settings, and personal space.
- The current action is blue over a dark inset lens. Pressing any item lifts the lens, including the current item. Horizontal drags follow the pointer and commit on release. The lens snaps and then returns to its inset material.
- Native links and buttons support taps and keyboard activation. Vertical touch movement and canceled drags restore the current route.

## Open-source optics review

| Source revision | License | Rendering and compatibility |
| --- | --- | --- |
| [Schwarzerbaum/liquid-glass-react, f0562cc](https://github.com/Schwarzerbaum/liquid-glass-react/tree/f0562cc) | MIT | React SVG filter with separate channel displacement and optional shader maps. Its multiple displacement passes and component-wide filter are heavier than this dock needs. LibreTV already uses the published package on other Friday surfaces. |
| [tomagranate/liquid-glass, efe4892](https://github.com/tomagranate/liquid-glass/tree/efe4892) | MIT | Generates a rounded-rectangle normal map and displaces painted content. Its plain SVG filter can work on Chrome, Firefox and Safari, but renders the layer's own pixels. |
| [samasante/liquid-glass, 4e7b769](https://github.com/samasante/liquid-glass/tree/4e7b769) | MIT | Uses a signed distance field and a channel split. The copied DOM or WebGL rendering paths introduce synchronization and performance costs for the dock. |
| [dpawlikowski/liquid-glass, 0e98505](https://github.com/dpawlikowski/liquid-glass/tree/0e98505) | MIT | Separates the backdrop from edge highlights in CSS. Native blur and saturation provide a portable baseline. |

The navigation implements a capsule normal map in a single small texture and applies one SVG displacement pass during interaction on Friday's Chromium optical backend. WebKit uses the native backdrop and CSS edge highlights. Safe mode, solid material, and reduced-motion settings disable the corresponding effects. The edge highlights approximate chromatic fringes. The navigation adds no package or copied upstream source.

## Material

- Translucent layered fills, backdrop blur and saturation, fine edge highlights, and restrained ambient shadows.
- Light and dark themes use separate material tokens and maintain legibility.
- Press feedback is subtle and does not rely on glow effects.
- Respect `prefers-reduced-motion`.
- The material must not obscure poster artwork or video content.

## Shared component language

Apply the same material tokens and capsule geometry across the top navigation, sidebar navigation, search controls, category filters, collection tabs, pagination, form actions, and floating action surfaces. Compact controls use a full pill radius; larger category tiles and panels retain generous continuous Apple-like corners while sharing the same translucent material. New floating panels and menus should reuse these tokens rather than introducing unrelated glass treatments.

## Scope and validation

All implementation remains on `feature/libretv-ipad-edition-product`, based on the iPad Edition foundation branch. Preview deployment is isolated to the iPad Edition Preview Worker. No production deployment, main-branch change, or PR merge is authorized by this specification.

CI success and HTTP route checks are not substitutes for real iPad visual acceptance.


## Implementation notes

- Compact controls use a full capsule radius; category tiles and large panels retain larger continuous corners.
- Media artwork and video surfaces are intentionally excluded from global glass overlays.
- Use `-webkit-backdrop-filter` alongside `backdrop-filter` for Safari compatibility, with translucent fills remaining legible when blur is unavailable.
- Verify touch targets, safe-area placement, scrolling, and light/dark contrast on a real iPad after Preview deployment.

## Design Engine integration

The six-pillar system is defined in [IPAD-DESIGN-ENGINE-ROADMAP.md](./IPAD-DESIGN-ENGINE-ROADMAP.md). This Liquid Glass document remains the material-specific reference; it must follow the shared material, motion, spatial, accessibility, and performance tokens defined by that roadmap.

Safari baseline: translucent fill, backdrop blur where available, edge contrast, highlight and shadow. SVG displacement/refraction and chromatic aberration are optional progressive enhancements only. A missing displacement filter must never make the navigation or controls unreadable.

Preview rollout: [deploy-ipad-edition-preview]

## Friday Global Liquid Glass V1.1

The root provider reuses the existing light, dark and system theme settings.
Friday rendering preferences have their own storage key. The environment examples
in appearance settings keep their selection in the current view only.

| Surface | Material |
| --- | --- |
| Shared navigation and controls | Regular |
| Actions over artwork | Clear |
| Panels, dialogs and appearance settings | Frosted |
| Watch controls | Cinema |
| Surfaces with a known background tone | Ambient |
| Reduced transparency, explicit solid mode or renderer failure | Solid |

On supported Chromium clients, larger shared surfaces can use the locked
`liquid-glass-react@1.1.1` adapter. WebKit uses bounded CSS blur and an
inset edge highlight. Other browsers use native CSS or solid fill based on
capability. Chromium Auto quality backs off after clustered long tasks and
recovers after a quiet period. A renderer error affects the decorative
layer and selects solid fallback. Friday attempts one recovery after 30 seconds
before retaining solid fallback for the session.

Watch controls read existing playback state. Protected playback and hidden
controls suppress control backdrop filtering. Player input handlers, video
frames and decoding are outside the appearance pipeline. Local ambient tones
come from known backgrounds or explicit surface metadata.

The iPad navigation capsule uses one decorative highlight that moves between
native navigation targets. Reduced Motion disables the transition. The same
material tokens cover shared dialogs, menus, dock, desktop search, iPad search
and collection controls, artwork actions, and the cinema toolbars.

The Preview workflow runs `scripts/friday-glass-browser-audit.mjs` against the
isolated Worker. It checks light and dark settings at four viewport sizes,
settings CLS, solid ambient text contrast, persistence, and capsule animation.
For a local playback comparison, supply `FRIDAY_MEDIA_FIXTURE` (an at least
four-second WebM clip) and `FRIDAY_BASELINE_URL`; the audit plays the same bytes
through the standard watch route and compares decoded and dropped frames.

Release acceptance still requires TestSprite service credentials and physical
iPhone/iPad Safari. The controlled WebM exercise measures Chromium playback
independently of external sources. Device checks should include dragging the
seek bar in both orientations, playing and pausing, opening the quality menu,
reduced motion, and the visible glass fallback on Safari.
