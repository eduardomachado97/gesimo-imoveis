import { consolidarGrupo, BlocoDoGrupo } from './consolidar-grupo';

describe('consolidarGrupo', () => {
    const maria = { idLocador: '10', percentualParticipacao: 50 };
    const joao = { idLocador: '20', percentualParticipacao: 50 };

    const lojaA: BlocoDoGrupo = {
        idContrato: '1',
        proprietarios: [maria, joao],
        aluguelBase: 3000,
        despesas: [{ idDespesa: '7', tipo: 'CONDOMINIO', descricao: 'NOVEMBRO — Condomínio', valor: 100, idImovel: 1 }],
        ajustes: [],
    };
    const lojaB: BlocoDoGrupo = { idContrato: '2', proprietarios: [maria, joao], aluguelBase: 2000, despesas: [], ajustes: [] };

    it('soma os contratos do grupo num depósito único e cada locador recebe a soma de todas as lojas', () => {
        const { itens, totalAPagar } = consolidarGrupo([lojaA, lojaB]);

        expect(totalAPagar).toBe(5100); // 3000 + 2000 + 100
        const porLocador = Object.fromEntries(itens.map((item) => [item.idLocador, item]));
        expect(porLocador['10']).toMatchObject({ valorAluguel: 2500, valorReembolsos: 50, valorDescontos: 0, baseCalculoIrrf: 2500 });
        expect(porLocador['20']).toMatchObject({ valorAluguel: 2500, valorReembolsos: 50 });
    });

    it('a base do IRRF é a SOMA do aluguel de todas as lojas, não a de cada loja separada', () => {
        const { itens } = consolidarGrupo([lojaA, lojaB]);

        // 1.500 + 1.000 num único valor de 2.500 — a tabela progressiva vale sobre o total do mês
        expect(itens.find((item) => item.idLocador === '10')!.baseCalculoIrrf).toBe(2500);
    });

    it('abatimento do grupo todo reduz o total e a base do IRRF, dividido pela fatia de cada locador', () => {
        const { itens, totalAPagar } = consolidarGrupo([lojaA, lojaB], [{ tipo: 'DESCONTO', descricao: 'ABATIMENTO POR REPARO', valor: 500 }]);

        expect(totalAPagar).toBe(4600); // 5000 + 100 - 500
        expect(itens.find((item) => item.idLocador === '10')).toMatchObject({ valorDescontos: 250, baseCalculoIrrf: 2250 });
    });

    it('abatimento de uma loja específica entra pelos donos daquele contrato', () => {
        const comAbatimento: BlocoDoGrupo = { ...lojaB, ajustes: [{ tipo: 'DESCONTO', descricao: 'DESCONTO', valor: 200 }] };

        const { itens, totalAPagar } = consolidarGrupo([lojaA, comAbatimento]);

        expect(totalAPagar).toBe(4900);
        expect(itens.find((item) => item.idLocador === '20')!.valorDescontos).toBe(100);
    });

    it('acréscimo aumenta o total e não entra na base do IRRF', () => {
        const { itens, totalAPagar } = consolidarGrupo([lojaA, lojaB], [{ tipo: 'ACRESCIMO', descricao: 'ACERTO', valor: 100 }]);

        expect(totalAPagar).toBe(5200);
        expect(itens.find((item) => item.idLocador === '10')).toMatchObject({ valorReembolsos: 100, baseCalculoIrrf: 2500 });
    });

    it('contrato compartilhado é um bloco só: o aluguel único entra uma vez, não uma por loja', () => {
        const compartilhado: BlocoDoGrupo = { idContrato: '3', proprietarios: [maria, joao], aluguelBase: 5000, despesas: [], ajustes: [] };

        const { totalAPagar } = consolidarGrupo([compartilhado]);

        expect(totalAPagar).toBe(5000);
    });

    it('uma loja a mais com contrato à parte soma o aluguel dela ao do contrato compartilhado', () => {
        const compartilhado: BlocoDoGrupo = { idContrato: '3', proprietarios: [maria, joao], aluguelBase: 5000, despesas: [], ajustes: [] };

        const { itens, totalAPagar } = consolidarGrupo([compartilhado, lojaB]);

        expect(totalAPagar).toBe(7000);
        expect(itens.find((item) => item.idLocador === '10')!.valorAluguel).toBe(3500);
    });

    it('o total do depósito não depende do arredondamento do rateio (três donos de 33,33%)', () => {
        const tres = ['1', '2', '3'].map((idLocador) => ({ idLocador, percentualParticipacao: 33.33 }));

        const { totalAPagar } = consolidarGrupo([{ idContrato: '1', proprietarios: tres, aluguelBase: 1000, despesas: [], ajustes: [] }]);

        expect(totalAPagar).toBe(1000);
    });

    it('locadores diferentes por contrato: cada um soma só o que é dele', () => {
        const pedro = { idLocador: '30', percentualParticipacao: 100 };

        const { itens } = consolidarGrupo([lojaB, { idContrato: '4', proprietarios: [pedro], aluguelBase: 1000, despesas: [], ajustes: [] }]);

        expect(itens.find((item) => item.idLocador === '30')!.valorAluguel).toBe(1000);
        expect(itens.find((item) => item.idLocador === '10')!.valorAluguel).toBe(1000);
    });
});
