import { aplicarRetencaoDoLocatarioPj } from './retencao-irrf-pj';

describe('aplicarRetencaoDoLocatarioPj', () => {
    it('abate o IRRF do total a depositar e da parte de cada locador', () => {
        const resultado = aplicarRetencaoDoLocatarioPj(5000, [
            { valorIrrf: 120.5, valorAPagar: 3000 },
            { valorIrrf: 79.5, valorAPagar: 2000 },
        ]);

        expect(resultado.valorIrrfRetido).toBe(200);
        expect(resultado.totalAPagar).toBe(4800);
        expect(resultado.itens.map((item) => item.valorAPagar)).toEqual([2879.5, 1920.5]);
    });

    it('as partes dos locadores continuam somando o total a depositar', () => {
        const resultado = aplicarRetencaoDoLocatarioPj(3000, [
            { valorIrrf: 10.01, valorAPagar: 1000 },
            { valorIrrf: 20.02, valorAPagar: 2000 },
        ]);

        const somaDasPartes = resultado.itens.reduce((soma, item) => soma + item.valorAPagar, 0);
        expect(Math.round(somaDasPartes * 100) / 100).toBe(resultado.totalAPagar);
    });

    it('locador isento (IRRF 0) não reduz o total', () => {
        const resultado = aplicarRetencaoDoLocatarioPj(2000, [{ valorIrrf: 0, valorAPagar: 2000 }]);

        expect(resultado.valorIrrfRetido).toBe(0);
        expect(resultado.totalAPagar).toBe(2000);
    });

    it('recusa quando algum locador está sem IRRF calculado (sem tabela de IR)', () => {
        expect(() => aplicarRetencaoDoLocatarioPj(2000, [{ valorIrrf: null, valorAPagar: 2000 }])).toThrow('não há tabela de IR');
    });

    it('recusa quando o IRRF é maior que o total', () => {
        expect(() => aplicarRetencaoDoLocatarioPj(100, [{ valorIrrf: 150, valorAPagar: 100 }])).toThrow('maior que o total');
    });

    it('não altera os itens recebidos', () => {
        const itens = [{ valorIrrf: 50, valorAPagar: 1000 }];

        aplicarRetencaoDoLocatarioPj(1000, itens);

        expect(itens[0].valorAPagar).toBe(1000);
    });
});
