"use client";
// A number box that is a plain text box: no up/down arrows, and the mouse wheel or arrow keys never change the
// value (user, 2026-12-03: a scroll over a number box was silently changing inputs and so the budget). It takes
// digits and one decimal point only (commas pasted from Excel are dropped). While you type, the box keeps your own
// text ("12." stays "12."); when you leave it, it shows the saved value again. Out of the box, a value with
// leftover decimals from a calculation (332.164999999 from spreading a total over road lines) shows to 10
// significant digits (332.165); the saved value is unchanged, and clicking in shows it in full.
import { useState, type InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "inputMode"> & {
  value: string;
  onValue: (raw: string) => void;
};

const tidy = (v: string) => {
  const n = Number(v);
  return v !== "" && Number.isFinite(n) && !Number.isInteger(n) ? String(Number(n.toPrecision(10))) : v;
};

export function NumInput({ value, onValue, onFocus, onBlur, ...rest }: Props) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input {...rest} type="text" inputMode="decimal" autoComplete="off" spellCheck={false}
      value={text ?? tidy(value)}
      onFocus={(e) => { setText(value); onFocus?.(e); }}
      onBlur={(e) => { setText(null); onBlur?.(e); }}
      onChange={(e) => {
        const t = e.target.value.replace(/[,\s]/g, "");
        if (!/^\d*\.?\d*$/.test(t)) return; // anything else is ignored, so the box never holds a non-number
        setText(t);
        onValue(t);
      }} />
  );
}
