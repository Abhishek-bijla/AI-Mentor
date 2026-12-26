import { useId, useState, type InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & {
  label: string; value: string | number; onChange: (v: string) => void; check?: (v: string) => string | null; rows?: number; "data-testid"?: string;
};

/** An input that says what is wrong with it while the learner types, but not before they have been in it. */
export function TextField({ label, value, onChange, check, rows, className, ...rest }: Props) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const wrong = touched ? check?.(String(value)) ?? null : null;
  const shared = {
    ...rest, id, value, onBlur: () => setTouched(true), "aria-invalid": wrong ? true : undefined, "aria-describedby": wrong ? id + "e" : undefined,
    onChange: (e: { target: { value: string } }) => { if (value !== "") setTouched(true); onChange(e.target.value); },
  };
  return (
    <div className={className ?? "field"}>
      <label htmlFor={id}>{label}</label>
      {rows ? <textarea {...(shared as object)} rows={rows} /> : <input {...shared} />}
      <span className="field-error" id={id + "e"} role={wrong ? "status" : undefined}>{wrong}</span>
    </div>
  );
}
