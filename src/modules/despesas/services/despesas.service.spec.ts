import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DespesasService } from './despesas.service';

describe('DespesasService - buscarPorId e listarPorImovel', () => {
    let service: DespesasService;
    let prisma: any;

    const despesaBanco = {
        id: BigInt(1),
        idContratoLocacao: BigInt(10),
        descricao: 'IPTU',
        valor: 250,
        tipo: 'IPTU',
        status: 'EM_ABERTO',
        dataVencimento: new Date('2026-07-10'),
        dataPagamento: null,
    };

    beforeEach(() => {
        prisma = {
            despesa: { findUnique: jest.fn(), findMany: jest.fn() },
            contratolocacao: { findMany: jest.fn() },
        };
        service = new DespesasService(prisma);
    });

    it('buscarPorId devolve a despesa formatada (BigInt -> string, valor -> number)', async () => {
        prisma.despesa.findUnique.mockResolvedValue(despesaBanco);

        const resultado = await service.buscarPorId(1);

        expect(resultado).toMatchObject({ id: '1', idContratoLocacao: '10', valor: 250 });
    });

    it('buscarPorId lança 404 quando não existe', async () => {
        prisma.despesa.findUnique.mockResolvedValue(null);

        await expect(service.buscarPorId(999)).rejects.toThrow(NotFoundException);
    });

    it('listarPorImovel busca despesas de TODOS os contratos do imóvel (histórico incluso)', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(10) }, { id: BigInt(11) }]);
        prisma.despesa.findMany.mockResolvedValue([despesaBanco]);

        const resultado = await service.listarPorImovel(1);

        // contrato de um imóvel só OU contrato compartilhado em que o imóvel entra como adicional
        expect(prisma.contratolocacao.findMany).toHaveBeenCalledWith({
            where: { status: { not: 'INATIVO' }, OR: [{ idImovel: 1 }, { contratoimoveladicional: { some: { idImovel: 1 } } }] },
            select: { id: true },
        });
        // despesa de OUTRO imóvel do mesmo contrato compartilhado não entra; a sem imóvel (aluguel) entra
        expect(prisma.despesa.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { idContratoLocacao: { in: [BigInt(10), BigInt(11)] }, AND: [{ OR: [{ idImovel: null }, { idImovel: 1 }] }] },
            }),
        );
        expect(resultado).toHaveLength(1);
    });

    it('listarPorImovel devolve [] sem consultar despesas quando o imóvel não tem nenhum contrato', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([]);

        const resultado = await service.listarPorImovel(1);

        expect(resultado).toEqual([]);
        expect(prisma.despesa.findMany).not.toHaveBeenCalled();
    });

    it('emAberto=true filtra EM_ABERTO ou PAGA-sem-comprovante', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(10) }]);
        prisma.despesa.findMany.mockResolvedValue([]);

        await service.listarPorImovel(1, true);

        expect(prisma.despesa.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    idContratoLocacao: { in: [BigInt(10)] },
                    AND: [
                        { OR: [{ idImovel: null }, { idImovel: 1 }] },
                        { OR: [{ status: 'EM_ABERTO' }, { status: 'PAGA', comprovantePagamento: null }] },
                    ],
                },
            }),
        );
    });

    it('emAberto ausente/false não aplica o filtro de status', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(10) }]);
        prisma.despesa.findMany.mockResolvedValue([]);

        await service.listarPorImovel(1);

        const args = prisma.despesa.findMany.mock.calls[0][0];
        expect(args.where.AND).toHaveLength(1); // só o filtro de imóvel
    });

    // Achado real: o badge "Quitada"/"Paga, falta comprovante" do front lê despesa.temComprovante —
    // antes desta correção o campo nem existia na resposta (CAMPOS_DESPESA omite a coluna de
    // propósito), então o badge nunca conseguia distinguir os dois casos.
    it('expõe "temComprovante" (booleano) sem nunca devolver o buffer do comprovante em si', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(10) }]);
        prisma.despesa.findMany.mockResolvedValue([
            { ...despesaBanco, id: BigInt(1), status: 'PAGA', comprovantePagamento: Buffer.from('pdf-fake') },
            { ...despesaBanco, id: BigInt(2), status: 'PAGA', comprovantePagamento: null },
        ]);

        const [paga, pagaSemComprovante] = await service.listarPorImovel(1);

        expect(paga.temComprovante).toBe(true);
        expect(paga).not.toHaveProperty('comprovantePagamento');
        expect(pagaSemComprovante.temComprovante).toBe(false);
    });

    it('seleciona a coluna comprovantePagamento (bounded a um imóvel) junto dos campos padrão', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(10) }]);
        prisma.despesa.findMany.mockResolvedValue([]);

        await service.listarPorImovel(1);

        const args = prisma.despesa.findMany.mock.calls[0][0];
        expect(args.select).toMatchObject({ comprovantePagamento: true, id: true, status: true });
    });
});

describe('DespesasService - criarParcelada', () => {
    let service: DespesasService;
    let prisma: any;

    // A divisão em partes iguais é feita no FRONT (só para sugerir); o service recebe sempre a lista
    // já definida — por isso o teste usa valores deliberadamente desiguais, como um usuário editaria.
    const dtoBase = {
        idContratoLocacao: 10,
        descricao: 'IPTU 2026',
        tipo: 'IPTU',
        parcelas: [
            { valor: 333.33, dataVencimento: new Date(Date.UTC(2026, 0, 10)) },
            { valor: 333.33, dataVencimento: new Date(Date.UTC(2026, 1, 10)) },
            { valor: 333.34, dataVencimento: new Date(Date.UTC(2026, 2, 10)) },
        ],
    };

    beforeEach(() => {
        prisma = {
            contratolocacao: { findUnique: jest.fn().mockResolvedValue({ id: BigInt(10) }) },
            despesa: {
                // Cada chamada de create() devolve a própria linha que recebeu, já com um ID fake
                create: jest.fn((args: any) => Promise.resolve({ id: BigInt(args.data.numeroParcela), ...args.data })),
            },
            // Forma "array de operações" do $transaction, igual à usada pelo service de reajuste
            $transaction: jest.fn((operacoes: any[]) => Promise.all(operacoes)),
        };
        service = new DespesasService(prisma);
    });

    it('rejeita quando o contrato informado não existe', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue(null);

        await expect(service.criarParcelada(dtoBase as any)).rejects.toThrow(NotFoundException);
        expect(prisma.despesa.create).not.toHaveBeenCalled();
    });

    it('cria uma despesa por parcela, todas com o mesmo grupoParcelamento', async () => {
        const resultado = await service.criarParcelada(dtoBase as any);

        expect(resultado).toHaveLength(3);
        expect(prisma.despesa.create).toHaveBeenCalledTimes(3);

        const gruposGerados = new Set(resultado.map((d: any) => d.grupoParcelamento));
        expect(gruposGerados.size).toBe(1); // todas as 3 parcelas compartilham o mesmo grupo
    });

    it('numera as parcelas na descrição e preenche numeroParcela/totalParcelas', async () => {
        const resultado = await service.criarParcelada(dtoBase as any);

        expect(resultado.map((d: any) => d.descricao)).toEqual([
            'IPTU 2026 (1/3)',
            'IPTU 2026 (2/3)',
            'IPTU 2026 (3/3)',
        ]);
        expect(resultado.map((d: any) => d.numeroParcela)).toEqual([1, 2, 3]);
        expect(resultado.every((d: any) => d.totalParcelas === 3)).toBe(true);
    });

    it('persiste exatamente o valor e o vencimento de cada parcela, sem recalcular nada', async () => {
        // Parcelas com valores desiguais, como se o usuário tivesse editado a sugestão do front
        const dtoComEdicao = {
            ...dtoBase,
            parcelas: [
                { valor: 100, dataVencimento: new Date(Date.UTC(2026, 0, 5)) },
                { valor: 250.75, dataVencimento: new Date(Date.UTC(2026, 2, 20)) },
            ],
        };

        const resultado = await service.criarParcelada(dtoComEdicao as any);

        expect(resultado.map((d: any) => d.valor)).toEqual([100, 250.75]);
        expect(resultado.map((d: any) => d.dataVencimento)).toEqual(dtoComEdicao.parcelas.map((p) => p.dataVencimento));
        expect(resultado.map((d: any) => d.numeroParcela)).toEqual([1, 2]);
        expect(resultado.every((d: any) => d.totalParcelas === 2)).toBe(true);
    });
});

describe('DespesasService - liquidarDespesa', () => {
    let service: DespesasService;
    let prisma: any;
    const arquivoFake: any = { buffer: Buffer.from('conteudo-fake') };

    beforeEach(() => {
        prisma = {
            despesa: { findUnique: jest.fn(), update: jest.fn((args: any) => Promise.resolve({ id: BigInt(1), idContratoLocacao: BigInt(10), ...args.data })) },
        };
        service = new DespesasService(prisma);
    });

    it('permite liquidar sem comprovante (arquivo é opcional, decisão do usuário)', async () => {
        prisma.despesa.findUnique.mockResolvedValue({ id: BigInt(1), status: 'EM_ABERTO', comprovantePagamento: null });

        const resultado = await service.liquidarDespesa(1, new Date('2026-03-08'), undefined);

        expect(resultado.status).toBe('PAGA');
        expect(prisma.despesa.update.mock.calls[0][0].data).not.toHaveProperty('comprovantePagamento');
    });

    it('404 quando a despesa não existe', async () => {
        prisma.despesa.findUnique.mockResolvedValue(null);

        await expect(service.liquidarDespesa(1, new Date(), arquivoFake)).rejects.toThrow(NotFoundException);
    });

    it('bloqueia quando já está PAGA *e com comprovante* (liquidada de verdade)', async () => {
        prisma.despesa.findUnique.mockResolvedValue({ id: BigInt(1), status: 'PAGA', comprovantePagamento: Buffer.from('ja-tem') });

        await expect(service.liquidarDespesa(1, new Date(), arquivoFake)).rejects.toThrow('já foi liquidada');
        expect(prisma.despesa.update).not.toHaveBeenCalled();
    });

    it('permite anexar o comprovante numa despesa PAGA mas SEM comprovante (dado importado por fora)', async () => {
        prisma.despesa.findUnique.mockResolvedValue({ id: BigInt(1), status: 'PAGA', comprovantePagamento: null });

        await expect(service.liquidarDespesa(1, new Date('2026-03-08'), arquivoFake)).resolves.toBeDefined();
        expect(prisma.despesa.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: 'PAGA' }) }),
        );
    });

    it('liquida normalmente uma despesa EM_ABERTO', async () => {
        prisma.despesa.findUnique.mockResolvedValue({ id: BigInt(1), status: 'EM_ABERTO', comprovantePagamento: null });

        const resultado = await service.liquidarDespesa(1, new Date('2026-03-08'), arquivoFake);

        expect(resultado.status).toBe('PAGA');
    });
});

describe('DespesasService - atualizarCompetencia', () => {
    let service: DespesasService;
    let prisma: any;

    beforeEach(() => {
        prisma = {
            despesa: {
                findUnique: jest.fn(),
                update: jest.fn((args: any) => Promise.resolve({ id: BigInt(1), idContratoLocacao: BigInt(10), valor: 1000, ...args.data })),
            },
        };
        service = new DespesasService(prisma);
    });

    it('404 quando a despesa não existe', async () => {
        prisma.despesa.findUnique.mockResolvedValue(null);

        await expect(service.atualizarCompetencia(99, new Date('2026-11-01'))).rejects.toThrow(NotFoundException);
        expect(prisma.despesa.update).not.toHaveBeenCalled();
    });

    // Achado real: despesas já PAGAS (lançadas antes do campo "competencia" existir) são exatamente
    // o caso mais comum que precisa dessa correção — nunca pode bloquear por status.
    it('corrige a competência mesmo de uma despesa já PAGA, sem bloquear pelo status', async () => {
        prisma.despesa.findUnique.mockResolvedValue({ id: BigInt(1) });

        const resultado = await service.atualizarCompetencia(1, new Date('2026-11-01'));

        expect(prisma.despesa.update).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: BigInt(1) }, data: { competencia: new Date('2026-11-01') } }),
        );
        expect(resultado.competencia).toEqual(new Date('2026-11-01'));
    });
});

describe('DespesasService - atualizarDados', () => {
    let service: DespesasService;
    let prisma: any;

    beforeEach(() => {
        prisma = {
            despesa: {
                findUnique: jest.fn(),
                update: jest.fn((args: any) => Promise.resolve({ id: BigInt(1), idContratoLocacao: BigInt(10), valor: 1000, ...args.data })),
            },
        };
        service = new DespesasService(prisma);
    });

    it('404 quando a despesa não existe', async () => {
        prisma.despesa.findUnique.mockResolvedValue(null);

        await expect(service.atualizarDados(99, { descricao: 'X' })).rejects.toThrow(NotFoundException);
    });

    it('altera só o que foi enviado e tira os espaços da descrição', async () => {
        prisma.despesa.findUnique.mockResolvedValue({ id: BigInt(1), status: 'EM_ABERTO' });

        await service.atualizarDados(1, { descricao: '  ALUGUEL DEZEMBRO ', valor: 1500 });

        expect(prisma.despesa.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: { descricao: 'ALUGUEL DEZEMBRO', valor: 1500 } }),
        );
    });

    it('despesa PAGA aceita corrigir a descrição, mas trava valor, tipo e vencimento', async () => {
        prisma.despesa.findUnique.mockResolvedValue({ id: BigInt(1), status: 'PAGA' });

        await expect(service.atualizarDados(1, { valor: 2000 })).rejects.toThrow('só permite corrigir a descrição');
        await expect(service.atualizarDados(1, { tipo: 'IPTU' as any })).rejects.toThrow(BadRequestException);

        await service.atualizarDados(1, { descricao: 'CORRIGIDA' });
        expect(prisma.despesa.update).toHaveBeenCalledTimes(1);
    });
});

describe('DespesasService - despesa de um imóvel de contrato compartilhado e despesa de grupo', () => {
    let service: DespesasService;
    let prisma: any;

    const dadosBase: any = { descricao: 'Rateio', valor: 350, tipo: 'OUTRA', dataVencimento: new Date('2026-12-10') };

    beforeEach(() => {
        prisma = {
            despesa: {
                create: jest.fn((args: any) => Promise.resolve({ id: BigInt(1), valor: args.data.valor, ...args.data })),
            },
            contratolocacao: { findUnique: jest.fn(), findFirst: jest.fn() },
            grupoimovel: { findUnique: jest.fn() },
            $transaction: jest.fn((promessas: any[]) => Promise.all(promessas)),
        };
        service = new DespesasService(prisma);
    });

    describe('criarAvulsa com idImovel', () => {
        it('aceita o imóvel quando ele é um dos que o contrato cobre', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ id: BigInt(5), idImovel: 1, contratoimoveladicional: [{ idImovel: 2 }] });

            await service.criarAvulsa({ ...dadosBase, idContratoLocacao: 5, idImovel: 2 });

            expect(prisma.despesa.create).toHaveBeenCalledWith({ data: expect.objectContaining({ idImovel: 2 }) });
        });

        it('recusa um imóvel que não faz parte do contrato', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ id: BigInt(5), idImovel: 1, contratoimoveladicional: [] });

            await expect(service.criarAvulsa({ ...dadosBase, idContratoLocacao: 5, idImovel: 9 })).rejects.toThrow('não faz parte do contrato');
            expect(prisma.despesa.create).not.toHaveBeenCalled();
        });
    });

    describe('criarParaGrupo', () => {
        const grupo = { id: 1, nome: 'Lojas Centro', imovel: [{ id: 1 }, { id: 2 }, { id: 3 }] };

        beforeEach(() => {
            prisma.grupoimovel.findUnique.mockResolvedValue(grupo);
            // lojas 1 e 2 dividem o contrato 10; a loja 3 tem o seu próprio (11)
            prisma.contratolocacao.findFirst.mockImplementation(async ({ where }: any) => {
                const idImovel = where.OR[0].idImovel;
                return { id: BigInt(idImovel === 3 ? 11 : 10) };
            });
        });

        it('cria uma despesa por loja com o MESMO valor, no contrato de cada uma, ligadas pelo mesmo vínculo', async () => {
            const resultado = await service.criarParaGrupo({ ...dadosBase, idGrupo: 1 });

            expect(resultado).toHaveLength(3);
            const gravacoes = prisma.despesa.create.mock.calls.map((chamada: any[]) => chamada[0].data);
            expect(gravacoes.map((g: any) => [g.idImovel, Number(g.idContratoLocacao), g.valor])).toEqual([
                [1, 10, 350],
                [2, 10, 350],
                [3, 11, 350],
            ]);
            expect(new Set(gravacoes.map((g: any) => g.grupoReplicacao)).size).toBe(1);
            expect(gravacoes[0].grupoReplicacao).toBeTruthy();
        });

        it('lança só nas lojas escolhidas', async () => {
            await service.criarParaGrupo({ ...dadosBase, idGrupo: 1, idsImoveis: [2] });

            expect(prisma.despesa.create).toHaveBeenCalledTimes(1);
        });

        it('recusa loja que não é do grupo', async () => {
            await expect(service.criarParaGrupo({ ...dadosBase, idGrupo: 1, idsImoveis: [99] })).rejects.toThrow('não faz parte do grupo');
        });

        it('recusa tudo (não cria nada) se alguma loja não tem contrato ativo, dizendo qual', async () => {
            prisma.contratolocacao.findFirst.mockImplementation(async ({ where }: any) =>
                where.OR[0].idImovel === 2 ? null : { id: BigInt(10) },
            );

            await expect(service.criarParaGrupo({ ...dadosBase, idGrupo: 1 })).rejects.toThrow('não têm contrato ativo para receber a despesa: 2');
            expect(prisma.despesa.create).not.toHaveBeenCalled();
        });

        it('404 para grupo inexistente', async () => {
            prisma.grupoimovel.findUnique.mockResolvedValue(null);

            await expect(service.criarParaGrupo({ ...dadosBase, idGrupo: 9 })).rejects.toThrow(NotFoundException);
        });
    });
});

describe('DespesasService - proprietário responsável pela despesa', () => {
    let service: DespesasService;
    let prisma: any;

    const despesaPaga = { id: BigInt(1), status: 'PAGA', tipo: 'MANUTENCAO', valor: 100, idLocadorDestino: null, idContratoLocacao: BigInt(10), idImovel: null };

    beforeEach(() => {
        prisma = {
            despesa: {
                findUnique: jest.fn().mockResolvedValue(despesaPaga),
                create: jest.fn().mockImplementation(({ data }: any) => ({ id: BigInt(2), ...data })),
                update: jest.fn().mockImplementation(({ data }: any) => ({ ...despesaPaga, ...data })),
            },
            contratolocacao: { findUnique: jest.fn().mockResolvedValue({ id: BigInt(10), idImovel: 1, status: 'ATIVO', contratoimoveladicional: [] }) },
            propriedadeimovel: { findFirst: jest.fn().mockResolvedValue({ idImovel: 1 }) },
        };
        service = new DespesasService(prisma);
    });

    const nova: any = { idContratoLocacao: 10, descricao: 'Conserto', valor: 100, tipo: 'MANUTENCAO', dataVencimento: new Date('2026-12-10') };

    it('sem informar, a despesa não tem responsável (dividida pela posse)', async () => {
        await service.criarAvulsa(nova);

        expect(prisma.despesa.create.mock.calls[0][0].data).toMatchObject({ idLocadorDestino: null });
    });

    it('aceita um proprietário do imóvel como responsável', async () => {
        const criada: any = await service.criarAvulsa({ ...nova, idLocadorDestino: 3 });

        expect(criada.idLocadorDestino).toBe('3');
    });

    it('recusa responsável em aluguel ou acréscimo, e quem não é dono', async () => {
        await expect(service.criarAvulsa({ ...nova, tipo: 'ACRESCIMO', idLocadorDestino: 3 })).rejects.toThrow('não abatem do locador');
        prisma.propriedadeimovel.findFirst.mockResolvedValue(null);
        await expect(service.criarAvulsa({ ...nova, idLocadorDestino: 99 })).rejects.toThrow('não é proprietário');
        expect(prisma.despesa.create).not.toHaveBeenCalled();
    });

    it('permite trocar o responsável mesmo numa despesa PAGA', async () => {
        await service.atualizarDados(1, { idLocadorDestino: 3 } as any);

        expect(prisma.despesa.update.mock.calls[0][0].data).toMatchObject({ idLocadorDestino: BigInt(3) });
    });

    it('trocar o tipo para acréscimo limpa o responsável', async () => {
        prisma.despesa.findUnique.mockResolvedValue({ ...despesaPaga, status: 'EM_ABERTO', idLocadorDestino: BigInt(3) });

        await service.atualizarDados(1, { tipo: 'ACRESCIMO' } as any);

        expect(prisma.despesa.update.mock.calls[0][0].data).toMatchObject({ idLocadorDestino: null });
    });
});
