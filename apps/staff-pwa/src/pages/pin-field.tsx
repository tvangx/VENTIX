import { Field } from "@/components/ui/field";

export function PinField({ label, hint, error }: { label: string; hint?: string; error?: string }) {
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      name="pin"
      type="password"
      inputMode="numeric"
      autoComplete="off"
      pattern="[0-9]{6}"
      title="6 chữ số"
      maxLength={6}
      required
    />
  );
}
