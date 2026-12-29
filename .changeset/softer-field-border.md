---
"@getloopscale/ui": patch
---

Fields have a softer border, the same one as in `loopzero-ui`. `Input`, `Textarea`, `Select`, `PinInput`, `EnvVarEditor` and `EvaluatorForm` draw it at 1.9:1 against a dark card and 1.7:1 against a light one. It was 4.3:1 and 3.5:1. The focus ring and the red border of an invalid field are the same as before, and so are `Checkbox` and `RadioGroup`. The new border is below the 3:1 that WCAG 1.4.11 asks for. To bring the stronger one back on a field, pass `className="border-muted-foreground/75"`.
