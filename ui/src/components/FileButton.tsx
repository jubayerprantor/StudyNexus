import type { ChangeEvent, ReactNode, Ref } from "react";

interface FileButtonProps {
  children: ReactNode;
  accept: string;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
}

/** Chooses a file with a normal app button. A file can also be dropped on it. */
export function FileButton({ children, accept, disabled, inputRef, onChange }: FileButtonProps) {
  return (
    <label className="sn-btn sn-file-btn">
      {children}
      <input ref={inputRef} type="file" accept={accept} disabled={disabled} onChange={onChange} />
    </label>
  );
}
