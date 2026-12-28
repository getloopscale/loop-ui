---
"@getloopscale/ui": minor
---

Fields have a border you can see. `Input`, `Textarea`, `Select`, `Checkbox`, `RadioGroup`, `PinInput`, `EnvVarEditor` and `EvaluatorForm` draw their edge with a mix of `--muted-foreground` that keeps 3:1 against the page and the card in both themes (WCAG 1.4.11). Before, an empty radio or checkbox almost vanished on a card. The fields of `loopzero-ui` use the same border, so the two kits match on one screen.
