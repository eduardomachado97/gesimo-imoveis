import { detectarTipoArquivo } from './detectar-tipo-arquivo';

describe('detectarTipoArquivo', () => {
    it('reconhece um PDF pela assinatura "%PDF"', () => {
        const buffer = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('resto do arquivo')]);

        expect(detectarTipoArquivo(buffer)).toEqual({ mimeType: 'application/pdf', extensao: 'pdf' });
    });

    it('reconhece um JPEG pela assinatura 0xFFD8FF', () => {
        const buffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

        expect(detectarTipoArquivo(buffer)).toEqual({ mimeType: 'image/jpeg', extensao: 'jpg' });
    });

    it('reconhece um PNG pela assinatura de 8 bytes', () => {
        const buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

        expect(detectarTipoArquivo(buffer)).toEqual({ mimeType: 'image/png', extensao: 'png' });
    });

    it('cai no fallback genérico quando nenhuma assinatura conhecida bate', () => {
        const buffer = Buffer.from('conteúdo qualquer, sem assinatura conhecida');

        expect(detectarTipoArquivo(buffer)).toEqual({ mimeType: 'application/octet-stream', extensao: 'bin' });
    });
});
