// O comprovante de pagamento aceita PDF ou imagem no front (accept=".pdf,image/*") mas o banco só
// guarda os bytes crus (Bytes/LONGBLOB) — nenhum campo de mimetype é persistido. Pra servir o
// download com o Content-Type/extensão corretos (em vez de assumir ".pdf" sempre, que mislabela
// qualquer comprovante enviado como foto), detecta o tipo pelos bytes de assinatura do próprio
// arquivo (idêntico ao que o comando Unix "file" faz).
const ASSINATURAS: { teste: (buffer: Buffer) => boolean; mimeType: string; extensao: string }[] = [
    { teste: (b) => b.subarray(0, 4).toString('latin1') === '%PDF', mimeType: 'application/pdf', extensao: 'pdf' },
    { teste: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, mimeType: 'image/jpeg', extensao: 'jpg' },
    { teste: (b) => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', mimeType: 'image/png', extensao: 'png' },
];

export function detectarTipoArquivo(buffer: Buffer): { mimeType: string; extensao: string } {
    const assinatura = ASSINATURAS.find((a) => a.teste(buffer));
    if (!assinatura) return { mimeType: 'application/octet-stream', extensao: 'bin' };
    return { mimeType: assinatura.mimeType, extensao: assinatura.extensao };
}
