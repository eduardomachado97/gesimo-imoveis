import { aplicarSelecao, lerSelecaoDaConsulta, listarItensDoLocador, selecionarItens } from './itens-do-locador';

const despesa = (id: string, tipo: string, valor: number, sobrescrever: any = {}) => ({
    id, tipo, valor, descricao: `Item ${id}`, status: 'PAGA', idLocadorDestino: null,
    competencia: '2026-11-01', dataVencimento: '2026-11-10', dataPagamento: '2026-11-08', ...sobrescrever,
});

const emAberto = { status: 'EM_ABERTO', dataPagamento: null };
const repassePago = { valorBruto: 1000, valorComissao: 50, valorLiquido: 950, pendente: false };

describe('listarItensDoLocador', () => {
    it('traz todas as despesas menos o aluguel e o acréscimo, na fatia da posse', () => {
        const itens = listarItensDoLocador(
            [despesa('1', 'ALUGUEL', 1000), despesa('2', 'ACRESCIMO', 100), despesa('3', 'CONDOMINIO', 200), despesa('4', 'DESCONTO', 60)],
            '10', 50, '2026-11',
        );

        expect(itens.map((item) => [item.idDespesa, item.valor])).toEqual([['3', 100], ['4', 30]]);
    });

    it('marca por padrão as pagas do mês e os descontos do mês, mesmo em aberto', () => {
        const itens = listarItensDoLocador(
            [despesa('1', 'CONDOMINIO', 100), despesa('2', 'IPTU', 100, emAberto), despesa('3', 'DESCONTO', 100, emAberto)],
            '10', 100, '2026-11',
        );

        expect(Object.fromEntries(itens.map((item) => [item.idDespesa, item.marcadoPorPadrao]))).toEqual({ '1': true, '2': false, '3': true });
    });

    it('despesa com proprietário responsável vale cheia para ele e não aparece para os outros', () => {
        const despesas = [despesa('1', 'MANUTENCAO', 200, { idLocadorDestino: '10' })];

        expect(listarItensDoLocador(despesas, '10', 50, '2026-11')[0].valor).toBe(200);
        expect(listarItensDoLocador(despesas, '20', 50, '2026-11')).toEqual([]);
    });

    it('de outros meses só aparece o que está em aberto, e nunca vem marcado', () => {
        const itens = listarItensDoLocador(
            [despesa('1', 'DESCONTO', 200, { competencia: '2026-10-01', ...emAberto }), despesa('2', 'IPTU', 100, { competencia: '2026-10-01' })],
            '10', 100, '2026-11',
        );

        expect(itens.map((item) => [item.idDespesa, item.marcadoPorPadrao])).toEqual([['1', false]]);
    });
});

describe('selecionarItens', () => {
    const disponiveis = listarItensDoLocador([despesa('1', 'CONDOMINIO', 200), despesa('2', 'IPTU', 100, emAberto)], '10', 100, '2026-11');

    it('sem escolha, entram as marcadas por padrão', () => {
        expect(selecionarItens(disponiveis).map((item) => item.idDespesa)).toEqual(['1']);
    });

    it('com escolha, entram exatamente as escolhidas; lista vazia = nenhuma', () => {
        expect(selecionarItens(disponiveis, ['2']).map((item) => item.idDespesa)).toEqual(['2']);
        expect(selecionarItens(disponiveis, [])).toEqual([]);
    });

    it('recusa um id que não está disponível', () => {
        expect(() => selecionarItens(disponiveis, ['99'])).toThrow('não podem entrar');
    });
});

describe('aplicarSelecao', () => {
    const itens = listarItensDoLocador([despesa('1', 'CONDOMINIO', 200), despesa('2', 'DESCONTO', 30)], '10', 100, '2026-11');

    it('repasse = aluguel − comissão − despesas; a comissão não muda', () => {
        expect(aplicarSelecao(repassePago, itens)).toMatchObject({ valorBruto: 1000, valorComissao: 50, valorDespesas: 230, valorLiquido: 720, pendente: false });
    });

    it('permite desmarcar aluguel ou comissão', () => {
        expect(aplicarSelecao(repassePago, [], { incluirComissao: false }).valorLiquido).toBe(1000);
        expect(aplicarSelecao(repassePago, itens, { incluirAluguel: false, incluirComissao: false }).valorLiquido).toBe(-230);
    });

    it('aluguel incluído e não pago deixa o líquido pendente', () => {
        const pendente = { valorBruto: 0, valorComissao: 0, valorLiquido: 0, pendente: true };

        expect(aplicarSelecao(pendente, itens)).toMatchObject({ pendente: true, valorLiquido: 0, valorDespesas: 230 });
    });
});

describe('lerSelecaoDaConsulta', () => {
    it('distingue "não informado" (padrão) de "vazio" (nenhuma despesa)', () => {
        expect(lerSelecaoDaConsulta({})).toEqual({});
        expect(lerSelecaoDaConsulta({ idsDespesas: '' })).toEqual({ idsDespesas: [] });
        expect(lerSelecaoDaConsulta({ idsDespesas: '1,2', incluirComissao: 'false' })).toEqual({ idsDespesas: ['1', '2'], incluirComissao: false });
    });
});
