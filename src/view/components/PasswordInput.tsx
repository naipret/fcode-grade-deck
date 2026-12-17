import { useState, type ChangeEvent, type ReactElement, type Ref } from "react";
import { EyeIcon, EyeOffIcon } from "./Icons";

interface PasswordInputProps {
  ref?: Ref<HTMLInputElement>;
  id: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  minLength?: number;
  maxLength?: number;
  required?: boolean;
  autoComplete?: string;
  disabled?: boolean;
  className?: string;
  "aria-invalid"?: boolean;
}

/**
 * Renders a password input field with an integrated show or hide toggle button.
 *
 * @param props standard input attributes and change handler
 * @returns password input element with visibility toggle
 */
export function PasswordInput({
  ref,
  id,
  value,
  onChange,
  placeholder,
  minLength,
  maxLength,
  required,
  autoComplete,
  disabled,
  className = "input input-bordered w-full",
  "aria-invalid": ariaInvalid,
}: PasswordInputProps): ReactElement {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative w-full">
      <input
        ref={ref}
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        minLength={minLength}
        maxLength={maxLength}
        required={required}
        autoComplete={autoComplete}
        disabled={disabled}
        aria-invalid={ariaInvalid}
        className={`${className} pr-10`}
      />
      <button
        type="button"
        className="btn btn-ghost btn-xs btn-square absolute right-1.5 top-1/2 -translate-y-1/2 opacity-70 hover:opacity-100"
        aria-label={visible ? "Hide password" : "Show password"}
        disabled={disabled}
        onClick={() => {
          setVisible((prev) => !prev);
        }}
      >
        {visible ? (
          <EyeOffIcon className="w-4 h-4" />
        ) : (
          <EyeIcon className="w-4 h-4" />
        )}
      </button>
    </div>
  );
}
