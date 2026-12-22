export type FileInput = { name: string; mime: string; data: string };
const LIMIT = 2 * 1024 * 1024;
const base64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(new Error('Não foi possível ler o arquivo.')); r.readAsDataURL(b); });
/** O servidor só aceita nome simples; "Ação nº 1.jpg" vira "Acao n 1.jpg". */
const cleanName = (n: string) => n.normalize('NFD').replace(/[^A-Za-z0-9_. -]/g, '').replace(/^\.+/, '').slice(-90).trim();

/** Lê o anexo. Foto acima de 2 MB é reduzida aqui, em vez de recusar a foto do celular. */
export async function readUpload(file: File): Promise<FileInput> {
  const image = file.type.startsWith('image/');
  if (!['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(file.type)) throw new Error('Use PNG, JPG, WEBP ou PDF.');
  const stem = cleanName(file.name.replace(/\.[^.]*$/, '')) || 'arquivo';
  if (file.size <= LIMIT) return { name: stem + ({ 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'application/pdf': '.pdf' } as Record<string, string>)[file.type]!, mime: file.type, data: await base64(file) };
  if (!image) throw new Error('O PDF deve ter até 2 MB. Reduza o arquivo ou informe o link oficial dele.');
  const bitmap = await createImageBitmap(file);
  for (const side of [2000, 1600, 1200]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.85));
    if (blob && blob.size <= LIMIT) return { name: stem + '.jpg', mime: 'image/jpeg', data: await base64(blob) };
  }
  throw new Error('Não foi possível reduzir a imagem para 2 MB.');
}
