/** Give the person a file made in the page, to save or open. */
export function saveFile(content: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(content);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
