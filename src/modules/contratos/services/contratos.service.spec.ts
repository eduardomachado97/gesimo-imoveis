import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ContratosService } from './contratos.service';
import { IndiceReajuste } from '../dto/aplicar-reajuste.dto';

describe('ContratosService - vínculo com a posse do imóvel', () => {
    let service: ContratosService;
    let prisma: any;

    const dto: any = {
        idImovel: 1,
        nome: 'Contrato Rua Teste, 10',
        idLocador: 10,
        idLocatario: 20,
        dataInicio: new Date('2026-01-01'),
        valorAluguel: 1000,
        comissao: 0.1,
    };

    beforeEach(() => {
        prisma = {
            imovel: {
                findUnique: jest.fn(),
                update: jest.fn(),
                updateMany: jest.fn(),
            },
            contratoimoveladicional: {
                create: jest.fn(),
                deleteMany: jest.fn(),
            },
            contratolocacao: {
                create: jest.fn().mockResolvedValue({ id: BigInt(1), idImovel: 1, idLocador: BigInt(10), idLocatario: BigInt(20) }),
                findFirst: jest.fn(),
                findMany: jest.fn().mockResolvedValue([]),
                findUnique: jest.fn(),
                update: jest.fn(),
            },
            reajustecontrato: {
                create: jest.fn(),
                findMany: jest.fn().mockResolvedValue([]),
            },
            $transaction: jest.fn(),
        };
        //aplicarReajuste usa a forma "array" do $transaction (promises já criadas); os demais usam a forma "callback"
        prisma.$transaction.mockImplementation((arg: any) =>
            typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
        );

        service = new ContratosService(prisma);
    });

    it('rejeita locador que não é proprietário quando o imóvel tem posse cadastrada', async () => {
        prisma.imovel.findUnique.mockResolvedValue({
            id: 1,
            status: 'DISPONIVEL',
            propriedadeimovel: [{ idLocador: BigInt(99), percentualParticipacao: 100 }],
        });

        await expect(service.criar(dto)).rejects.toThrow(BadRequestException);
        expect(prisma.contratolocacao.create).not.toHaveBeenCalled();
    });

    it('aceita locador que é um dos proprietários', async () => {
        prisma.imovel.findUnique.mockResolvedValue({
            id: 1,
            status: 'DISPONIVEL',
            propriedadeimovel: [
                { idLocador: BigInt(10), percentualParticipacao: 50 },
                { idLocador: BigInt(99), percentualParticipacao: 50 },
            ],
        });

        await expect(service.criar(dto)).resolves.toBeDefined();
        expect(prisma.imovel.updateMany).toHaveBeenCalledWith({ where: { id: { in: [1] } }, data: { status: 'ALUGADO' } });
    });

    it('mantém o comportamento antigo para imóvel sem proprietários cadastrados', async () => {
        prisma.imovel.findUnique.mockResolvedValue({ id: 1, status: 'DISPONIVEL', propriedadeimovel: [] });

        await expect(service.criar(dto)).resolves.toBeDefined();
    });

    it('listarTodos converte os filtros para o tipo do banco', async () => {
        await service.listarTodos({ idImovel: 1, idLocatario: 20 });

        expect(prisma.contratolocacao.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    status: { not: 'INATIVO' },
                    AND: [
                        // o contrato compartilhado também "tem" cada imóvel adicional
                        { OR: [{ idImovel: 1 }, { contratoimoveladicional: { some: { idImovel: 1 } } }] },
                        // o co-locatário também "tem" o contrato: casa com o principal OU com um adicional
                        {
                            OR: [
                                { idLocatario: BigInt(20) },
                                { locatarioadicional: { some: { idLocatario: BigInt(20) } } },
                            ],
                        },
                    ],
                },
            }),
        );
    });

    it('listarTodos sem filtros só esconde os contratos apagados (INATIVO)', async () => {
        await service.listarTodos();

        expect(prisma.contratolocacao.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { status: { not: 'INATIVO' }, AND: [] } }),
        );
    });
});

describe('ContratosService - reajuste', () => {
    let service: ContratosService;
    let prisma: any;

    const contratoAtivo = {
        id: BigInt(5),
        idImovel: 1,
        idLocador: BigInt(10),
        idLocatario: BigInt(20),
        status: 'ATIVO',
        valorAluguel: 12000,
        dataReajuste: new Date('2026-07-01T00:00:00.000Z'),
        periodicidade: 'ANUAL',
    };

    beforeEach(() => {
        prisma = {
            contratolocacao: {
                findUnique: jest.fn().mockResolvedValue(contratoAtivo),
                update: jest.fn().mockImplementation(({ data }: any) => ({ ...contratoAtivo, ...data })),
            },
            reajustecontrato: {
                create: jest.fn().mockImplementation(({ data }: any) => ({ id: BigInt(1), ...data })),
                findMany: jest.fn().mockResolvedValue([]),
            },
            $transaction: jest.fn(),
        };
        prisma.$transaction.mockImplementation((arg: any) =>
            typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
        );

        service = new ContratosService(prisma);
    });

    it('rejeita reajuste em contrato que não está ATIVO', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue({ ...contratoAtivo, status: 'ENCERRADO' });

        await expect(
            service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM, percentual: 3.18 } as any),
        ).rejects.toThrow(BadRequestException);
    });

    it('404 quando o contrato não existe', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue(null);

        await expect(
            service.aplicarReajuste(999, { indice: IndiceReajuste.IGPM, percentual: 3.18 } as any),
        ).rejects.toThrow(NotFoundException);
    });

    it('rejeita quando nem percentual nem valorNovo são informados', async () => {
        await expect(service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM } as any)).rejects.toThrow(
            BadRequestException,
        );
    });

    it('calcula o novo valor a partir do percentual', async () => {
        const resultado = await service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM, percentual: 3.18 } as any);

        expect(resultado.reajuste.valorAnterior).toBe(12000);
        expect(resultado.reajuste.valorNovo).toBe(12381.6); // 12000 * 1.0318
        expect(resultado.reajuste.percentual).toBe(3.18);
        expect(resultado.contrato.valorAluguel).toBe(12381.6);
    });

    it('calcula o percentual equivalente a partir do valorNovo', async () => {
        const resultado = await service.aplicarReajuste(5, { indice: IndiceReajuste.IPCA, valorNovo: 12381.32 } as any);

        expect(resultado.reajuste.percentual).toBeCloseTo(3.1777, 3);
    });

    it('avança a próxima data de reajuste em exatamente 1 ano (periodicidade ANUAL)', async () => {
        await service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM, percentual: 5 } as any);

        expect(prisma.contratolocacao.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ dataReajuste: new Date('2027-07-01T00:00:00.000Z') }),
            }),
        );
    });

    it('avança a próxima data de reajuste em 6 meses (periodicidade SEMESTRAL)', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue({ ...contratoAtivo, periodicidade: 'SEMESTRAL' });

        await service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM, percentual: 5 } as any);

        expect(prisma.contratolocacao.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ dataReajuste: new Date('2027-01-01T00:00:00.000Z') }),
            }),
        );
    });

    it('avança a próxima data de reajuste em 1 mês (periodicidade MENSAL)', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue({ ...contratoAtivo, periodicidade: 'MENSAL' });

        await service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM, percentual: 5 } as any);

        expect(prisma.contratolocacao.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ dataReajuste: new Date('2026-08-01T00:00:00.000Z') }),
            }),
        );
    });

    it('usa ANUAL como padrão quando o contrato não tem periodicidade definida (dado legado)', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue({ ...contratoAtivo, periodicidade: undefined });

        await service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM, percentual: 5 } as any);

        expect(prisma.contratolocacao.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ dataReajuste: new Date('2027-07-01T00:00:00.000Z') }),
            }),
        );
    });

    it('rejeita valorNovo menor ou igual a zero (índice OUTRO, sem a trava de variação positiva)', async () => {
        await expect(
            service.aplicarReajuste(5, { indice: IndiceReajuste.OUTRO, percentual: -100 } as any),
        ).rejects.toThrow(BadRequestException);
    });

    it('rejeita reajuste por IGPM com variação negativa, mesmo que o valor novo ainda seja positivo', async () => {
        await expect(
            service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM, percentual: -1 } as any),
        ).rejects.toThrow('variação do IGPM informada (-1%) é zero ou negativa');
    });

    it('rejeita reajuste por IPCA com variação zero', async () => {
        await expect(
            service.aplicarReajuste(5, { indice: IndiceReajuste.IPCA, percentual: 0 } as any),
        ).rejects.toThrow(BadRequestException);
    });

    it('NÃO bloqueia índice OUTRO/INCC com percentual negativo (continua permitido, como antes)', async () => {
        const resultado = await service.aplicarReajuste(5, { indice: IndiceReajuste.OUTRO, percentual: -2 } as any);

        expect(resultado.reajuste.valorNovo).toBe(11760); // 12000 * 0.98
    });

    it('não bloqueia IGPM/IPCA aplicado via valorNovo (correção manual explícita), mesmo equivalente a uma queda', async () => {
        const resultado = await service.aplicarReajuste(5, { indice: IndiceReajuste.IGPM, valorNovo: 11000 } as any);

        expect(resultado.contrato.valorAluguel).toBe(11000);
    });

    it('listarReajustes devolve o histórico ordenado do mais recente ao mais antigo', async () => {
        await service.listarReajustes(5);

        expect(prisma.reajustecontrato.findMany).toHaveBeenCalledWith({
            where: { idContrato: BigInt(5) },
            orderBy: { dataReajuste: 'desc' },
        });
    });
});

describe('ContratosService - renomear', () => {
    let service: ContratosService;
    let prisma: any;

    beforeEach(() => {
        prisma = {
            contratolocacao: {
                findUnique: jest.fn(),
                update: jest.fn(),
            },
        };
        service = new ContratosService(prisma);
    });

    it('404 quando o contrato não existe', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue(null);

        await expect(service.renomear(99, { nome: 'Novo nome' })).rejects.toThrow(NotFoundException);
        expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
    });

    it.each(['ATIVO', 'ENCERRADO', 'CANCELADO'])(
        'permite renomear um contrato com status %s (é só um rótulo, não um termo financeiro)',
        async (status) => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ id: BigInt(5), status });
            prisma.contratolocacao.update.mockResolvedValue({
                id: BigInt(5),
                idImovel: 1,
                idLocador: BigInt(10),
                idLocatario: BigInt(20),
                nome: 'Contrato Rua Teste, 10',
            });

            const resultado = await service.renomear(5, { nome: 'Contrato Rua Teste, 10' });

            expect(prisma.contratolocacao.update).toHaveBeenCalledWith({
                where: { id: BigInt(5) },
                data: { nome: 'Contrato Rua Teste, 10' },
            });
            expect(resultado.nome).toBe('Contrato Rua Teste, 10');
        },
    );
});

describe('ContratosService - baixarArquivo', () => {
    let service: ContratosService;
    let prisma: any;

    beforeEach(() => {
        prisma = { contratolocacao: { findUnique: jest.fn() } };
        service = new ContratosService(prisma);
    });

    it('404 quando o contrato não existe', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue(null);

        await expect(service.baixarArquivo(99)).rejects.toThrow(NotFoundException);
    });

    it('404 quando o contrato existe mas não tem arquivo anexado', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue({ contratoDigitalizado: null });

        await expect(service.baixarArquivo(5)).rejects.toThrow('não possui um arquivo PDF anexado');
    });

    it('devolve o PDF mesmo de um contrato ENCERRADO (é um documento histórico, não trava pelo status)', async () => {
        prisma.contratolocacao.findUnique.mockResolvedValue({ contratoDigitalizado: Buffer.from('%PDF-fake') });

        const resultado = await service.baixarArquivo(5);

        expect(prisma.contratolocacao.findUnique).toHaveBeenCalledWith({
            where: { id: BigInt(5) },
            select: { contratoDigitalizado: true },
        });
        expect(Buffer.isBuffer(resultado)).toBe(true);
        expect(resultado.toString()).toBe('%PDF-fake');
    });
});

describe('ContratosService - contrato compartilhado por mais de um imóvel', () => {
    let service: ContratosService;
    let prisma: any;

    const dtoCompartilhado: any = {
        idImovel: 1,
        idsImoveisAdicionais: [2],
        nome: 'Contrato Lojas X e Y',
        idLocador: 10,
        idLocatario: 20,
        dataInicio: new Date('2026-01-01'),
        valorAluguel: 5000,
        comissao: 0.1,
    };

    const imovelLivre = (id: number) => ({ id, status: 'DISPONIVEL', propriedadeimovel: [{ idLocador: BigInt(10), percentualParticipacao: 100 }] });

    beforeEach(() => {
        prisma = {
            imovel: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
            contratoimoveladicional: { create: jest.fn(), deleteMany: jest.fn() },
            contratolocacao: {
                create: jest.fn().mockResolvedValue({ id: BigInt(1), idImovel: 1, idLocador: BigInt(10), idLocatario: BigInt(20), contratoimoveladicional: [{ idImovel: 2 }] }),
                findUnique: jest.fn(),
                findFirst: jest.fn(),
                update: jest.fn().mockResolvedValue({ id: BigInt(1), idImovel: 1, idLocador: BigInt(10), idLocatario: BigInt(20) }),
            },
            $transaction: jest.fn(),
        };
        prisma.$transaction.mockImplementation((arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg)));
        prisma.imovel.findUnique.mockImplementation(async ({ where }: any) => imovelLivre(where.id));

        service = new ContratosService(prisma);
    });

    it('cria um contrato para os dois imóveis, com o aluguel único, e aluga os dois', async () => {
        const resultado = await service.criar(dtoCompartilhado);

        expect(prisma.contratolocacao.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    idImovel: 1,
                    valorAluguel: 5000,
                    contratoimoveladicional: { create: [{ idImovel: 2 }] },
                }),
            }),
        );
        expect(prisma.imovel.updateMany).toHaveBeenCalledWith({ where: { id: { in: [1, 2] } }, data: { status: 'ALUGADO' } });
        expect(resultado.imoveisAdicionais).toEqual([2]);
    });

    it('recusa o contrato inteiro se QUALQUER imóvel não está disponível (nada é criado)', async () => {
        prisma.imovel.findUnique.mockImplementation(async ({ where }: any) =>
            where.id === 2 ? { ...imovelLivre(2), status: 'ALUGADO' } : imovelLivre(where.id),
        );

        await expect(service.criar(dtoCompartilhado)).rejects.toThrow('imóvel 2');
        expect(prisma.contratolocacao.create).not.toHaveBeenCalled();
    });

    it('recusa imóvel repetido no mesmo contrato', async () => {
        await expect(service.criar({ ...dtoCompartilhado, idsImoveisAdicionais: [1] })).rejects.toThrow('mais de uma vez');
    });

    it('exige que o locador do contrato seja proprietário de cada imóvel', async () => {
        prisma.imovel.findUnique.mockImplementation(async ({ where }: any) =>
            where.id === 2 ? { ...imovelLivre(2), propriedadeimovel: [{ idLocador: BigInt(77), percentualParticipacao: 100 }] } : imovelLivre(where.id),
        );

        await expect(service.criar(dtoCompartilhado)).rejects.toThrow('não é proprietário do imóvel 2');
    });

    describe('adicionar e remover imóvel', () => {
        const contratoCom = (adicionais: number[], status = 'ATIVO') => ({
            id: BigInt(1), idImovel: 1, idLocador: BigInt(10), idLocatario: BigInt(20), status,
            contratoimoveladicional: adicionais.map((idImovel) => ({ idImovel })),
        });

        it('adiciona a loja ao contrato ativo e a deixa ALUGADA', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoCom([]));

            await service.adicionarImovel(1, 3);

            expect(prisma.contratoimoveladicional.create).toHaveBeenCalledWith({ data: { idContrato: BigInt(1), idImovel: 3 } });
            expect(prisma.imovel.update).toHaveBeenCalledWith({ where: { id: 3 }, data: { status: 'ALUGADO' } });
        });

        it('recusa adicionar imóvel que já está no contrato ou contrato que não está ativo', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoCom([2]));
            await expect(service.adicionarImovel(1, 2)).rejects.toThrow('já faz parte');

            prisma.contratolocacao.findUnique.mockResolvedValue(contratoCom([], 'ENCERRADO'));
            await expect(service.adicionarImovel(1, 3)).rejects.toThrow('ATIVOS');
        });

        it('remove só uma loja: ela fica DISPONÍVEL e o contrato continua para as outras', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoCom([2, 3]));

            await service.removerImovel(1, 3);

            expect(prisma.contratoimoveladicional.deleteMany).toHaveBeenCalledWith({ where: { idContrato: BigInt(1), idImovel: 3 } });
            expect(prisma.imovel.updateMany).toHaveBeenCalledWith({ where: { id: 3, status: 'ALUGADO' }, data: { status: 'DISPONIVEL' } });
            expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
        });

        it('se sai o imóvel principal, o primeiro adicional assume o lugar dele', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoCom([2, 3]));

            await service.removerImovel(1, 1);

            expect(prisma.contratoimoveladicional.deleteMany).toHaveBeenCalledWith({ where: { idContrato: BigInt(1), idImovel: 2 } });
            expect(prisma.contratolocacao.update).toHaveBeenCalledWith({ where: { id: BigInt(1) }, data: { idImovel: 2 } });
        });

        it('contrato de um imóvel só não perde imóvel: deve ser rescindido', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoCom([]));

            await expect(service.removerImovel(1, 1)).rejects.toThrow('rescinda');
        });
    });

    describe('encerrarContratoDoImovel', () => {
        it('sem contrato ativo no imóvel, não faz nada', async () => {
            prisma.contratolocacao.findFirst.mockResolvedValue(null);

            await expect(service.encerrarContratoDoImovel(1)).resolves.toBeNull();
        });

        it('contrato de um imóvel só: rescinde e libera o imóvel', async () => {
            const contrato = { id: BigInt(1), idImovel: 1, idLocador: BigInt(10), idLocatario: BigInt(20), status: 'ATIVO', dataInicio: new Date('2026-01-01'), contratoimoveladicional: [] };
            prisma.contratolocacao.findFirst.mockResolvedValue(contrato);
            prisma.contratolocacao.findUnique.mockResolvedValue(contrato);
            prisma.contratolocacao.update.mockResolvedValue({ ...contrato, status: 'ENCERRADO' });

            await service.encerrarContratoDoImovel(1, new Date('2026-06-01'));

            expect(prisma.contratolocacao.update).toHaveBeenCalledWith(
                expect.objectContaining({ data: { status: 'ENCERRADO', dataFim: new Date('2026-06-01') } }),
            );
            expect(prisma.imovel.updateMany).toHaveBeenCalledWith({ where: { id: { in: [1] } }, data: { status: 'DISPONIVEL' } });
        });

        it('contrato compartilhado: só o imóvel pedido sai; o contrato não é rescindido', async () => {
            const contrato = { id: BigInt(1), idImovel: 1, idLocador: BigInt(10), idLocatario: BigInt(20), status: 'ATIVO', contratoimoveladicional: [{ idImovel: 2 }] };
            prisma.contratolocacao.findFirst.mockResolvedValue(contrato);
            prisma.contratolocacao.findUnique.mockResolvedValue(contrato);

            await service.encerrarContratoDoImovel(2);

            expect(prisma.contratoimoveladicional.deleteMany).toHaveBeenCalledWith({ where: { idContrato: BigInt(1), idImovel: 2 } });
            expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
        });
    });

    it('rescindir um contrato compartilhado libera todos os imóveis dele', async () => {
        const contrato = { id: BigInt(1), idImovel: 1, idLocador: BigInt(10), idLocatario: BigInt(20), status: 'ATIVO', dataInicio: new Date('2026-01-01'), contratoimoveladicional: [{ idImovel: 2 }, { idImovel: 3 }] };
        prisma.contratolocacao.findUnique.mockResolvedValue(contrato);
        prisma.contratolocacao.update.mockResolvedValue({ ...contrato, status: 'ENCERRADO' });

        await service.rescindir(1, new Date('2026-06-01'));

        expect(prisma.imovel.updateMany).toHaveBeenCalledWith({ where: { id: { in: [1, 2, 3] } }, data: { status: 'DISPONIVEL' } });
    });
});

describe('ContratosService - unificar contratos duplicados', () => {
    let service: ContratosService;
    let prisma: any;

    const donos = [{ idLocador: BigInt(10), percentualParticipacao: 100 }];
    const enderecoDaLoja = (rua: string) => ({ logradouro: rua, numero: '1', complemento: null, bairro: 'Centro', cidade: 'Itu', estado: 'SP', cep: '13300000' });

    //Um contrato de uma loja só: o mesmo locador (10) e o mesmo locatário (20) em todos
    const contratoDaLoja = (id: number, idImovel: number, sobrescritas: any = {}) => ({
        id: BigInt(id),
        idImovel,
        idLocador: BigInt(10),
        idLocatario: BigInt(20),
        status: 'ATIVO',
        contratoimoveladicional: [],
        imovel: { id: idImovel, propriedadeimovel: donos, endereco: enderecoDaLoja(`Rua ${idImovel}`) },
        ...sobrescritas,
    });

    beforeEach(() => {
        prisma = {
            contratolocacao: { findMany: jest.fn(), update: jest.fn() },
            contratoimoveladicional: { create: jest.fn() },
            $transaction: jest.fn((funcao: any) => funcao(prisma)),
        };
        prisma.contratolocacao.findMany.mockResolvedValue([contratoDaLoja(1, 101), contratoDaLoja(2, 102), contratoDaLoja(3, 103)]);

        service = new ContratosService(prisma);
        jest.spyOn(service, 'buscarPorId').mockResolvedValue({ id: '1' } as any);
    });

    it('exclui os duplicados e inclui a loja de cada um no contrato que fica, sem passar por DISPONÍVEL', async () => {
        await service.unificarContratos(1, [2, 3]);

        expect(prisma.contratolocacao.update).toHaveBeenCalledWith({ where: { id: BigInt(2) }, data: { status: 'INATIVO', statusAnteriorInativacao: 'ATIVO' } });
        expect(prisma.contratolocacao.update).toHaveBeenCalledWith({ where: { id: BigInt(3) }, data: { status: 'INATIVO', statusAnteriorInativacao: 'ATIVO' } });
        expect(prisma.contratoimoveladicional.create).toHaveBeenCalledWith({ data: { idContrato: BigInt(1), idImovel: 102 } });
        expect(prisma.contratoimoveladicional.create).toHaveBeenCalledWith({ data: { idContrato: BigInt(1), idImovel: 103 } });
        expect(prisma.contratolocacao.update).toHaveBeenCalledTimes(2);
    });

    it('recusa quando algum contrato não existe, sem alterar nada', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([contratoDaLoja(1, 101)]);

        await expect(service.unificarContratos(1, [2])).rejects.toThrow('não encontrado');
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('recusa lista vazia, repetida ou com o contrato que fica dentro', async () => {
        await expect(service.unificarContratos(1, [])).rejects.toThrow('ao menos um');
        await expect(service.unificarContratos(1, [2, 2])).rejects.toThrow('repetidos');
        await expect(service.unificarContratos(1, [1, 2])).rejects.toThrow('não pode estar na lista');
    });

    it('recusa locatário diferente (não é duplicidade)', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([contratoDaLoja(1, 101), contratoDaLoja(2, 102, { idLocatario: BigInt(99) })]);

        await expect(service.unificarContratos(1, [2])).rejects.toThrow('locador ou locatário diferente');
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('recusa duplicado que já cobre mais de uma loja', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([contratoDaLoja(1, 101), contratoDaLoja(2, 102, { contratoimoveladicional: [{ idImovel: 104 }] })]);

        await expect(service.unificarContratos(1, [2])).rejects.toThrow('já cobre mais de uma loja');
    });

    it('recusa contrato que não está ativo', async () => {
        prisma.contratolocacao.findMany.mockResolvedValue([contratoDaLoja(1, 101, { status: 'ENCERRADO' }), contratoDaLoja(2, 102)]);
        await expect(service.unificarContratos(1, [2])).rejects.toThrow('precisa estar ATIVO');

        prisma.contratolocacao.findMany.mockResolvedValue([contratoDaLoja(1, 101), contratoDaLoja(2, 102, { status: 'ENCERRADO' })]);
        await expect(service.unificarContratos(1, [2])).rejects.toThrow('não está ATIVO');
    });

    it('recusa loja com proprietários diferentes, porque a memória do grupo não consegue dividir o aluguel único', async () => {
        const outrosDonos = [{ idLocador: BigInt(10), percentualParticipacao: 50 }, { idLocador: BigInt(11), percentualParticipacao: 50 }];
        prisma.contratolocacao.findMany.mockResolvedValue([
            contratoDaLoja(1, 101),
            contratoDaLoja(2, 102, { imovel: { id: 102, propriedadeimovel: outrosDonos, endereco: enderecoDaLoja('Rua 102') } }),
        ]);

        await expect(service.unificarContratos(1, [2])).rejects.toThrow('proprietários ou percentuais diferentes');
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a ordem dos proprietários não importa na comparação', async () => {
        const dois = [{ idLocador: BigInt(10), percentualParticipacao: 50 }, { idLocador: BigInt(11), percentualParticipacao: 50 }];
        prisma.contratolocacao.findMany.mockResolvedValue([
            contratoDaLoja(1, 101, { imovel: { id: 101, propriedadeimovel: dois, endereco: enderecoDaLoja('Rua 101') } }),
            contratoDaLoja(2, 102, { imovel: { id: 102, propriedadeimovel: [...dois].reverse(), endereco: enderecoDaLoja('Rua 102') } }),
        ]);

        await expect(service.unificarContratos(1, [2])).resolves.toBeDefined();
    });
});
