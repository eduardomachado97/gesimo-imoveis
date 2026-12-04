import { InformeRendimentosService } from './informe-rendimentos.service';

describe('InformeRendimentosService', () => {
    let service: InformeRendimentosService;
    let imoveisService: any;
    let contratosService: any;
    let despesasService: any;
    let memoriaCalculoService: any;
    let irrfService: any;

    const imovel = {
        id: 1,
        classificacao: 'RESIDENCIAL',
        endereco: { rua: 'Rua Buenos Aires', numero: '113', bairro: 'Centro', cidade: 'Rio de Janeiro', estado: 'RJ', cep: '20070-020' },
        // Locador '10' é dono de 100% do imóvel por padrão; alguns testes sobrescrevem para simular posse partilhada.
        propriedadeimovel: [{ idLocador: '10', percentualParticipacao: 100 }],
    };

    const contrato = {
        id: '5',
        comissao: 0.05,
        dataInicio: new Date('2026-01-10'),
        idLocatario: '20',
    };

    const memoria = (competencia: string, idLocador: string, valores: Partial<{ valorAluguel: number; baseCalculoIrrf: number; valorIrrf: number }> = {}) => ({
        idContrato: '5',
        competencia,
        itens: [
            {
                idLocador,
                valorAluguel: valores.valorAluguel ?? 1000,
                baseCalculoIrrf: valores.baseCalculoIrrf ?? 1000,
                valorIrrf: valores.valorIrrf ?? 0,
            },
        ],
    });

    // Despesa "confirmação de recebimento": tipo ALUGUEL, status PAGA — o FATOR DECISIVO para o mês
    // entrar no informe (decisão do usuário, 12/10/2026), independente de existir Memória de Cálculo.
    // "comComprovante" default false — o comprovante NÃO é exigido para essa confirmação.
    const despesaAluguelPaga = (dataVencimento: string, idContratoLocacao = '5', valor = 1000, comComprovante = false) => ({
        tipo: 'ALUGUEL',
        status: 'PAGA',
        idContratoLocacao,
        dataVencimento,
        valor,
        comprovantePagamento: comComprovante ? Buffer.from('comprovante') : null,
    });

    beforeEach(() => {
        imoveisService = { buscarPorId: jest.fn().mockResolvedValue(imovel) };
        contratosService = { buscarPorId: jest.fn().mockResolvedValue(contrato), listarTodos: jest.fn().mockResolvedValue([]) };
        despesasService = { listarPorImovel: jest.fn().mockResolvedValue([]) };
        memoriaCalculoService = { listarPorImovel: jest.fn().mockResolvedValue([]) };
        irrfService = { calcular: jest.fn().mockResolvedValue({ valorIrrf: 0 }) };

        service = new InformeRendimentosService(imoveisService, contratosService, despesasService, memoriaCalculoService, irrfService, {} as any);
    });

    it('não bloqueia quando não há nenhuma memória nem despesa confirmada naquele ano — sai tudo zerado (decisão do usuário)', async () => {
        memoriaCalculoService.listarPorImovel.mockResolvedValue([memoria('2025-01-01', '10')]); // ano diferente

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas.every((linha) => linha.rendimentoBruto === 0)).toBe(true);
        expect(resultado.contrato).toBeNull();
    });

    it('não bloqueia quando há memória no ano, mas nenhuma despesa confirmada como paga — sai zerado, mas identifica o contrato/locatário (decisão do usuário)', async () => {
        memoriaCalculoService.listarPorImovel.mockResolvedValue([memoria('2026-09-01', '10')]);
        despesasService.listarPorImovel.mockResolvedValue([]); // nenhuma despesa ALUGUEL/PAGA

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas[8]).toMatchObject({ mes: 9, rendimentoBruto: 0 });
        // O cabeçalho (Fonte Pagadora/Locatário) identifica o contrato mesmo sem despesa confirmada —
        // isso é cadastro (quem é o inquilino), não depende de o aluguel ter sido recebido.
        expect(resultado.contrato).toMatchObject({ id: '5' });
    });

    it('a Memória de Cálculo gerada NÃO decide se o mês entra — só a despesa ALUGUEL/PAGA decide (decisão do usuário)', async () => {
        memoriaCalculoService.listarPorImovel.mockResolvedValue([
            memoria('2026-09-01', '10', { valorAluguel: 1000, baseCalculoIrrf: 1000 }), // gerada, mas sem despesa paga
            memoria('2026-10-01', '10', { valorAluguel: 1200, baseCalculoIrrf: 1200 }), // gerada e com despesa paga
        ]);
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-10-10')]);

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas[8]).toMatchObject({ mes: 9, rendimentoBruto: 0 }); // setembro: memória gerada, despesa não paga
        expect(resultado.linhas[9]).toMatchObject({ mes: 10, rendimentoBruto: 1200 }); // outubro: memória + despesa paga
    });

    it('a despesa ALUGUEL/PAGA sozinha (SEM nenhuma Memória de Cálculo gerada) já faz o mês entrar no informe', async () => {
        memoriaCalculoService.listarPorImovel.mockResolvedValue([]); // nenhuma memória gerada no ano inteiro
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-09-10', '5', 1000)]);

        const resultado = await service.montarInforme(1, 10, 2026);

        // Locador '10' tem 100% de participação: rendimento bruto = o próprio valor da despesa
        expect(resultado.linhas[8]).toMatchObject({ mes: 9, rendimentoBruto: 1000, valorComissao: 50 });
        expect(resultado.contrato).toMatchObject({ id: '5' }); // contrato identificado mesmo sem memória
    });

    it('sem Memória, rateia o valor da despesa pela % de participação do locador (posse partilhada)', async () => {
        imoveisService.buscarPorId.mockResolvedValue({
            ...imovel,
            propriedadeimovel: [
                { idLocador: '10', percentualParticipacao: 60 },
                { idLocador: '11', percentualParticipacao: 40 },
            ],
        });
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-09-10', '5', 1000)]);

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas[8].rendimentoBruto).toBe(600); // 1000 × 60%
    });

    it('sem Memória, calcula o IRRF na hora com a tabela vigente na competência do mês', async () => {
        irrfService.calcular.mockResolvedValue({ valorIrrf: 42 });
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-09-10', '5', 1000)]);

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas[8]).toMatchObject({ mes: 9, rendimentoBruto: 1000, impostoRetido: 42 });
        expect(irrfService.calcular).toHaveBeenCalledWith(
            expect.objectContaining({ baseCalculo: 1000, numeroDependentes: 0 }),
        );
        expect(irrfService.calcular.mock.calls[0][0].dataCompetencia.toISOString().slice(0, 10)).toBe('2026-09-01');
    });

    it('sem Memória e sem tabela IRRF vigente na competência, não bloqueia — o mês entra com IRRF zerado', async () => {
        irrfService.calcular.mockRejectedValue(new Error('Não há tabela IRRF vigente'));
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-09-10', '5', 1000)]);

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas[8]).toMatchObject({ mes: 9, rendimentoBruto: 1000, impostoRetido: 0 });
    });

    it('ignora a despesa confirmada quando o locador pedido não é proprietário deste imóvel', async () => {
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-09-10', '5', 1000)]);

        const resultado = await service.montarInforme(1, 999, 2026); // locador 999 não está em propriedadeimovel

        expect(resultado.linhas[8]).toMatchObject({ mes: 9, rendimentoBruto: 0 });
    });

    it('NÃO exige comprovante anexado na despesa de aluguel para confirmar o mês (decisão do usuário)', async () => {
        memoriaCalculoService.listarPorImovel.mockResolvedValue([memoria('2026-09-01', '10')]);
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-09-10', '5', 1000, false)]); // sem comprovante

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas[8].rendimentoBruto).toBe(1000);
    });

    it('ignora despesa ALUGUEL ainda EM_ABERTO (cobrada, mas não paga) — mês sai zerado, sem bloquear', async () => {
        despesasService.listarPorImovel.mockResolvedValue([
            { tipo: 'ALUGUEL', status: 'EM_ABERTO', idContratoLocacao: '5', dataVencimento: '2026-09-10', valor: 1000, comprovantePagamento: null },
        ]);

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas[8]).toMatchObject({ mes: 9, rendimentoBruto: 0 });
    });

    it('ignora memórias de OUTRO locador (posse partilhada) e de outros anos', async () => {
        memoriaCalculoService.listarPorImovel.mockResolvedValue([
            memoria('2026-01-01', '99'), // outro locador
            memoria('2025-12-01', '10'), // ano anterior
            memoria('2026-03-01', '10', { valorAluguel: 2000, baseCalculoIrrf: 1900, valorIrrf: 20 }),
        ]);
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-03-10')]);

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.linhas[2]).toMatchObject({ mes: 3, rendimentoBruto: 1900, impostoRetido: 20 });
        expect(resultado.totais.rendimentoBruto).toBe(1900);
    });

    it('resolve o endereço, classificação (Urbano/Rural) e o contrato mais recente para o cabeçalho', async () => {
        memoriaCalculoService.listarPorImovel.mockResolvedValue([memoria('2026-06-01', '10')]);
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-06-10')]);

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.imovel).toMatchObject({ endereco: 'Rua Buenos Aires, 113', uf: 'RJ', tipo: 'Urbano' });
        expect(resultado.contrato).toMatchObject({ id: '5', numero: '5', dataInicio: '2026-01-10' });
    });

    it('classifica como Rural quando o imóvel é RURAL', async () => {
        imoveisService.buscarPorId.mockResolvedValue({ ...imovel, classificacao: 'RURAL' });
        memoriaCalculoService.listarPorImovel.mockResolvedValue([memoria('2026-06-01', '10')]);
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-06-10')]);

        const resultado = await service.montarInforme(1, 10, 2026);

        expect(resultado.imovel.tipo).toBe('Rural');
    });

    it('gerarPdf delega a montagem do informe e devolve o PDF com o nome do arquivo', async () => {
        memoriaCalculoService.listarPorImovel.mockResolvedValue([memoria('2026-06-01', '10')]);
        despesasService.listarPorImovel.mockResolvedValue([despesaAluguelPaga('2026-06-10')]);

        const resultado = await service.gerarPdf(1, 10, 2026, { locador: { nome: 'Maria da Silva' } });

        expect(resultado.nomeArquivo).toBe('Informe de Rendimentos 2026 - Maria da Silva.pdf');
        expect(Buffer.isBuffer(resultado.buffer)).toBe(true);
        expect(resultado.buffer.length).toBeGreaterThan(0);
        //Assinatura de um PDF válido: todo arquivo PDF começa com "%PDF-"
        expect(resultado.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    });
});

describe('InformeRendimentosService - grupo de imóveis', () => {
    let service: InformeRendimentosService;
    let contratosService: any;
    let despesasService: any;
    let irrfService: any;
    let memoriaGrupoService: any;

    const donos = [
        { idLocador: '10', percentualParticipacao: 50 },
        { idLocador: '20', percentualParticipacao: 50 },
    ];
    const imovel = (id: number, rua: string) => ({
        id, classificacao: 'COMERCIAL', endereco: { rua, numero: String(id), complemento: null, bairro: 'Centro', cidade: 'Rio', estado: 'RJ', cep: '20000-000' },
    });
    // contrato 10 (5%) cobre as lojas 1 e 2; contrato 11 (10%) cobre a loja 3
    const contrato10 = { id: '10', comissao: 0.05, dataInicio: new Date('2026-01-01'), idLocatario: '99', imoveisAdicionais: [2] };
    const contrato11 = { id: '11', comissao: 0.1, dataInicio: new Date('2026-02-01'), idLocatario: '99', imoveisAdicionais: [] };

    const aluguelPago = (mes: string, valor: number, status = 'PAGA') => ({ tipo: 'ALUGUEL', status, valor, dataVencimento: new Date(`2026-${mes}-10`) });

    beforeEach(() => {
        contratosService = {
            listarTodos: jest.fn(async ({ idImovel }: any) => (idImovel === 3 ? [contrato11] : [contrato10])),
            buscarPorId: jest.fn(),
        };
        despesasService = {
            listarDespesas: jest.fn(async (idContrato: number) =>
                idContrato === 10 ? [aluguelPago('03', 5000), aluguelPago('04', 5000, 'EM_ABERTO')] : [aluguelPago('03', 2000)],
            ),
        };
        irrfService = { calcular: jest.fn().mockResolvedValue({ valorIrrf: 120 }) };
        memoriaGrupoService = {
            carregarGrupo: jest.fn().mockResolvedValue({ id: 1, nome: 'Lojas Centro', imovel: [imovel(1, 'Rua A'), imovel(2, 'Rua B'), imovel(3, 'Rua C')] }),
            proprietariosDoBloco: jest.fn().mockReturnValue(donos),
        };

        service = new InformeRendimentosService({} as any, contratosService, despesasService, {} as any, irrfService, memoriaGrupoService);
    });

    it('soma os contratos do grupo no mês, com a comissão de cada um, e só conta aluguel PAGO', async () => {
        const informe = await service.montarInformeDoGrupo(1, 10, 2026);

        // março: 2.500 (contrato 10) + 1.000 (contrato 11); abril não foi pago
        expect(informe.linhas[2]).toMatchObject({ mes: 3, rendimentoBruto: 3500, valorComissao: 225 }); // 125 + 100
        expect(informe.linhas[3].rendimentoBruto).toBe(0);
        expect(informe.totais.rendimentoBruto).toBe(3500);
    });

    it('o IRRF do mês é calculado UMA vez, sobre a soma das lojas', async () => {
        const informe = await service.montarInformeDoGrupo(1, 10, 2026);

        expect(irrfService.calcular).toHaveBeenCalledTimes(1);
        expect(irrfService.calcular).toHaveBeenCalledWith(expect.objectContaining({ baseCalculo: 3500 }));
        expect(informe.linhas[2].impostoRetido).toBe(120);
    });

    it('identifica o grupo, soma os endereços e usa o contrato mais recente no cabeçalho', async () => {
        const informe = await service.montarInformeDoGrupo(1, 10, 2026);

        expect(informe.grupo).toEqual({ nome: 'Lojas Centro' });
        expect(informe.imovel.endereco).toBe('Rua A, 1 e Rua B, 2 e Rua C, 3');
        expect(informe.contrato.numero).toBe('10'); // ambos em março: o primeiro encontrado fica
    });

    it('sem tabela de IR para a competência, não bloqueia: o mês entra com imposto zero', async () => {
        irrfService.calcular.mockRejectedValue(new Error('sem tabela'));

        const informe = await service.montarInformeDoGrupo(1, 10, 2026);

        expect(informe.linhas[2].rendimentoBruto).toBe(3500);
        expect(informe.linhas[2].impostoRetido).toBe(0);
    });

    it('404 para um locador que não é dono de nada no grupo', async () => {
        memoriaGrupoService.proprietariosDoBloco.mockReturnValue([{ idLocador: '77', percentualParticipacao: 100 }]);

        await expect(service.montarInformeDoGrupo(1, 10, 2026)).rejects.toThrow('não é proprietário');
    });

    it('gera o PDF do grupo com a linha "Referente ao grupo" e um nome de arquivo que o identifica', async () => {
        const { buffer, nomeArquivo } = await service.gerarPdfDoGrupo(1, 10, 2026, { locador: { nome: 'Maria', documento: '123' } });

        expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
        expect(nomeArquivo).toBe('Informe de Rendimentos 2026 - Lojas Centro - Maria.pdf');
    });

    it('o informe POR IMÓVEL recusa um imóvel de contrato compartilhado (contaria o aluguel em cada loja)', async () => {
        const porImovel = new InformeRendimentosService({} as any, contratosService, despesasService, {} as any, irrfService, memoriaGrupoService);

        await expect(porImovel.montarInforme(1, 10, 2026)).rejects.toThrow('informe de rendimentos do grupo');
    });
});
