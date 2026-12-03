export function readEmbeddedFile(id) {
  const element = document.getElementById(id);
  const encoded = element?.textContent.trim();
  if (!encoded) return null;

  const data = atob(encoded);
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);

  const file = new File([bytes], element.dataset.name, { type: element.dataset.mime });
  element.remove();
  return file;
}
