/** Reads a text field, ignoring File values that `FormData.get` can return. */
export function field(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}
