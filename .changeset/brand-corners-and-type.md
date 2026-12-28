---
"@getloopscale/ui": minor
---

The components follow the LoopScale brand and match `loopzero-ui` on a screen that uses both kits.

- **Corners and shadows:** the default theme has corners of 4px, 7px and 10px and draws no shadow. It had 6px, 14px and 20px, and shadows under cards and dialogs. `--shadow-*` stays for a theme that wants to set it.
- **Borders:** every neutral outline and divider has the same color.
- **Spacing:** the medium `Card`, `StatTile`, `ProjectCard`, `DomainConfig` and the other panels have 16px of padding, in place of 20px.
- **Type:** `text-title-md` goes from 20px to 16px and `text-label` from 14px to 13px, and the title of a medium `Card` uses `text-title-md`. `Badge` is 12px in the code font on the card surface and keeps the case of its text, so `<Badge>active</Badge>` reads "active" and no longer "ACTIVE".
- **Icons:** an error is a circled X in `Alert`, `Toast`, `FormField` and `PageShell`.
