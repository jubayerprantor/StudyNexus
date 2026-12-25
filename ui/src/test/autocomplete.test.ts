import { expect, it } from "vitest";

const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Returns each input or textarea tag. Braces can hold a ">", so it counts them. */
function fieldTags(source: string): string[] {
  return [...source.matchAll(/<(input|textarea)\b/g)].map((match) => {
    let depth = 0;
    let end = match.index;
    while (source[end] !== ">" || depth > 0) {
      if (source[end] === "{") depth++;
      if (source[end] === "}") depth--;
      end++;
    }
    return source.slice(match.index, end);
  });
}

it("turns off browser suggestions on every text field", () => {
  const noText = /type="(checkbox|radio|file|color|range|date|time)"/;
  const missing = Object.entries(sources).flatMap(([file, source]) =>
    fieldTags(source)
      .filter((tag) => !noText.test(tag) && !tag.includes('autoComplete="off"'))
      .map((tag) => `${file}: ${tag.slice(0, 80)}`),
  );
  expect(Object.keys(sources).length).toBeGreaterThan(10);
  expect(missing).toEqual([]);
});
