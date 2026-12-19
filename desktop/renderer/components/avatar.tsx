import { useMemo } from "react";
import { createAvatar } from "@originkit/avatars";

/** A generated picture: `animals` for people, `glyphs` for projects. */
export function Avatar({
  kind,
  seed,
  className,
}: {
  kind: "animals" | "glyphs";
  seed: string;
  className?: string;
}) {
  const src = useMemo(
    () =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(createAvatar(kind, seed))}`,
    [kind, seed],
  );
  return (
    <img
      className={`avatar-image ${className ?? ""}`}
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
