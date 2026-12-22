/** Hand the viewer a file. */
export function download(name: string, data: Uint8Array | Uint8Array[] | Blob, type = "application/octet-stream"): void {
  const blob = data instanceof Blob ? data : new Blob((Array.isArray(data) ? data : [data]) as BlobPart[], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
