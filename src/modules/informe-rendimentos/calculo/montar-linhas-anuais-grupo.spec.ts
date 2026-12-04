import { montarLinhasAnuaisDoGrupo } from './montar-linhas-anuais-grupo';

describe('montarLinhasAnuaisDoGrupo', () => {
    const comissoes = new Map([['1', 0.05], ['2', 0.1]]);

    it('sempre devolve 12 linhas, zeradas nos meses sem aluguel pago', () => {
        const { linhas, totais } = montarLinhasAnuaisDoGrupo([], comissoes, new Map());

        expect(linhas).toHaveLength(12);
        expect(linhas.every((linha) => linha.rendimentoBruto === 0 && linha.valorComissao === 0 && linha.impostoRetido === 0)).toBe(true);
        expect(totais).toEqual({ rendimentoBruto: 0, valorComissao: 0, impostoRetido: 0 });
    });

    it('soma os contratos do mesmo mês e aplica a comissão de CADA contrato', () => {
        const { linhas } = montarLinhasAnuaisDoGrupo(
            [
                { idContrato: '1', mes: 3, valorAluguel: 2500, baseCalculoIrrf: 2500 },
                { idContrato: '2', mes: 3, valorAluguel: 1000, baseCalculoIrrf: 1000 },
            ],
            comissoes,
            new Map([[3, 120]]),
        );

        // comissão: 2.500 × 5% + 1.000 × 10% = 125 + 100
        expect(linhas[2]).toEqual({ mes: 3, rendimentoBruto: 3500, valorComissao: 225, impostoRetido: 120 });
    });

    it('o imposto do mês vem pronto (calculado sobre a soma), não é somado contrato a contrato', () => {
        const { linhas, totais } = montarLinhasAnuaisDoGrupo(
            [
                { idContrato: '1', mes: 1, valorAluguel: 2500, baseCalculoIrrf: 2500 },
                { idContrato: '2', mes: 1, valorAluguel: 1000, baseCalculoIrrf: 1000 },
                { idContrato: '1', mes: 2, valorAluguel: 2500, baseCalculoIrrf: 2500 },
            ],
            comissoes,
            new Map([[1, 150], [2, 90]]),
        );

        expect(linhas[0].impostoRetido).toBe(150);
        expect(totais.impostoRetido).toBe(240);
        expect(totais.rendimentoBruto).toBe(6000);
    });
});
