import { agruparContratosSuspeitos } from './agrupar-contratos-suspeitos';

const contrato = (id: string, idLocatario: string, idsImoveis: number[], idLocador = '1', valorAluguel = 2500) => ({
    id, idLocador, idLocatario, valorAluguel, idsImoveis,
});

describe('agruparContratosSuspeitos', () => {
    it('agrupa contratos de uma loja só com o mesmo locador e o mesmo locatário', () => {
        const resultado = agruparContratosSuspeitos([contrato('10', '5', [101]), contrato('11', '5', [102]), contrato('12', '9', [103])]);

        expect(resultado).toHaveLength(1);
        expect(resultado[0].map((c) => c.id)).toEqual(['10', '11']);
    });

    it('não agrupa o mesmo locatário com locadores diferentes', () => {
        const resultado = agruparContratosSuspeitos([contrato('10', '5', [101], '1'), contrato('11', '5', [102], '2')]);

        expect(resultado).toEqual([]);
    });

    it('não agrupa o mesmo locatário com valores de aluguel diferentes (contratos separados de verdade)', () => {
        const resultado = agruparContratosSuspeitos([contrato('10', '5', [101], '1', 2000), contrato('11', '5', [102], '1', 1500)]);

        expect(resultado).toEqual([]);
    });

    it('um contrato compartilhado de 2000 mais um contrato próprio de 1500 do mesmo locatário não é suspeito', () => {
        const resultado = agruparContratosSuspeitos([contrato('10', '5', [101, 102], '1', 2000), contrato('11', '5', [103], '1', 1500)]);

        expect(resultado).toEqual([]);
    });

    it('ignora contrato que já cobre mais de uma loja', () => {
        const resultado = agruparContratosSuspeitos([contrato('10', '5', [101, 102]), contrato('11', '5', [103])]);

        expect(resultado).toEqual([]);
    });

    it('um contrato sozinho de um locatário não é suspeito', () => {
        expect(agruparContratosSuspeitos([contrato('10', '5', [101])])).toEqual([]);
    });

    it('separa dois locatários com duplicidade e ordena cada conjunto pelo id', () => {
        const resultado = agruparContratosSuspeitos([
            contrato('30', '5', [103]),
            contrato('20', '6', [201]),
            contrato('9', '5', [101]),
            contrato('21', '6', [202]),
        ]);

        expect(resultado).toHaveLength(2);
        expect(resultado.map((conjunto) => conjunto.map((c) => c.id)).sort()).toEqual([
            ['20', '21'],
            ['9', '30'],
        ]);
    });
});
