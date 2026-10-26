import { calcularRepasse } from './calcular-repasse';

describe('calcularRepasse', () => {
    it('aluguel pago, 1 locador (100%): comissão sobre o valor cheio', () => {
        const resultado = calcularRepasse({
            valorAluguel: 3429.74,
            aluguelPago: true,
            percentualParticipacao: 100,
            comissaoFracao: 0.05, // 5% — mesma convenção de contrato.comissao no banco
        });

        expect(resultado.pendente).toBe(false);
        expect(resultado.valorBruto).toBe(3429.74);
        expect(resultado.valorComissao).toBe(171.49); // 3429.74 * 0.05, arredondado
        expect(resultado.valorLiquido).toBe(3258.25); // 3429.74 - 171.49
    });

    it('posse partilhada: comissão incide só sobre a FATIA deste locador, não sobre o total', () => {
        const resultado = calcularRepasse({
            valorAluguel: 1000,
            aluguelPago: true,
            percentualParticipacao: 60, // este locador tem 60% do imóvel
            comissaoFracao: 0.1,
        });

        expect(resultado.valorBruto).toBe(600); // 1000 * 60%
        expect(resultado.valorComissao).toBe(60); // 600 * 10% (NÃO 1000 * 10%)
        expect(resultado.valorLiquido).toBe(540);
    });

    it('aluguel ainda não pago: tudo zerado, marcado como pendente, nunca lança erro', () => {
        const resultado = calcularRepasse({
            valorAluguel: 2000,
            aluguelPago: false,
            percentualParticipacao: 100,
            comissaoFracao: 0.05,
        });

        expect(resultado).toEqual({ valorBruto: 0, valorComissao: 0, valorLiquido: 0, pendente: true });
    });

    it('arredonda a centavos', () => {
        const resultado = calcularRepasse({
            valorAluguel: 999.99,
            aluguelPago: true,
            percentualParticipacao: 33.33,
            comissaoFracao: 0.075,
        });

        expect(Number.isInteger(resultado.valorBruto * 100)).toBe(true);
        expect(Number.isInteger(resultado.valorComissao * 100)).toBe(true);
        expect(Number.isInteger(resultado.valorLiquido * 100)).toBe(true);
    });
});
