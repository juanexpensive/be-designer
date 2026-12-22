# Design System

Three-column studio board inspired by Crayons.

## Palette & Typography

- **Primary ink & actions:** Deep navy `#12344d`
- **Selection & active pins:** Cobalt blue `#2c5cc5`
- **Canvas surface:** Cool light gray `#f5f7f9`
- **Dark theme:** Equivalent high-contrast dark surfaces
- **Typography & controls:** System UI font stack, `34px` controls with `4px` border radius

## Interaction Patterns

- The canvas occupies the center column while notes display their sampled `#rrggbb` color swatch.
- The note editor floats next to the target element and never covers it; it is non-modal.
- Keyboard shortcuts are rendered with `<kbd>` next to every action.
- Every new action is registered in `commands` (`public/actions.js`), which automatically powers shortcuts, the command palette, and the help sheet.
- Reversible actions never ask for confirmation: execute immediately and offer **Undo**.
