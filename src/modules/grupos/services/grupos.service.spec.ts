import { ConflictException, NotFoundException } from '@nestjs/common';
import { GruposService } from './grupos.service';

describe('GruposService - contratos ao mexer na composição do grupo', () => {
    let service: GruposService;
    let prisma: any;
    let contratosService: any;

    //O grupo 1 tem as lojas 1, 2 e 3 (as lojas 1 e 2 dividem o contrato 10; a 3 tem o contrato 11)
    const contratoDaLoja = (idImovel: number) =>
        idImovel === 3
            ? { id: BigInt(11), nome: 'Contrato Loja 3', contratoimoveladicional: [] }
            : { id: BigInt(10), nome: 'Contrato Lojas 1 e 2', contratoimoveladicional: [{ idImovel: 2 }] };

    beforeEach(() => {
        prisma = {
            grupoimovel: {
                findUnique: jest.fn().mockResolvedValue({ id: 1, nome: 'Lojas Centro', imovel: [] }),
                update: jest.fn(),
                delete: jest.fn(),
            },
            imovel: {
                findMany: jest.fn(),
                updateMany: jest.fn(),
            },
            contratolocacao: { findMany: jest.fn().mockResolvedValue([]) },
            $transaction: jest.fn((funcao: any) => funcao(prisma)),
        };
        contratosService = {
            buscarContratoAtivoDoImovel: jest.fn(async (idImovel: number) => contratoDaLoja(idImovel)),
            encerrarContratoDoImovel: jest.fn().mockResolvedValue({}),
            rescindir: jest.fn().mockResolvedValue({}),
        };
        //validarImoveis (imóveis novos) e "quem está saindo" usam imovel.findMany; aqui só a segunda importa
        prisma.imovel.findMany.mockImplementation(async ({ where }: any) => {
            if (where.idGrupo === 1 && where.id?.notIn) return [{ id: 3 }]; // a loja 3 está saindo
            if (where.idGrupo === 1) return [{ id: 1 }, { id: 2 }, { id: 3 }]; // membros do grupo
            return [{ id: 1, status: 'ALUGADO', idGrupo: 1, grupo: { nome: 'Lojas Centro' } }, { id: 2, status: 'ALUGADO', idGrupo: 1, grupo: { nome: 'Lojas Centro' } }];
        });

        service = new GruposService(prisma, contratosService);
    });

    describe('tirar uma loja do grupo', () => {
        it('recusa (409) quando a loja que sai tem contrato ativo e nenhuma decisão foi dada, sem alterar nada', async () => {
            const tentativa = service.atualizar(1, { idsImoveis: [1, 2] });

            await expect(tentativa).rejects.toBeInstanceOf(ConflictException);
            await expect(tentativa).rejects.toMatchObject({
                response: {
                    codigo: 'DECISAO_DE_CONTRATO_NECESSARIA',
                    imoveis: [{ idImovel: 3, idContrato: '11', nomeContrato: 'Contrato Loja 3', compartilhado: false }],
                },
            });
            expect(prisma.imovel.updateMany).not.toHaveBeenCalled();
            expect(contratosService.encerrarContratoDoImovel).not.toHaveBeenCalled();
        });

        it('MANTER_CONTRATO: a loja sai do grupo e o contrato dela não é tocado', async () => {
            await service.atualizar(1, { idsImoveis: [1, 2], decisoesDeSaida: { '3': 'MANTER_CONTRATO' } });

            expect(prisma.imovel.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { idGrupo: null } }));
            expect(contratosService.encerrarContratoDoImovel).not.toHaveBeenCalled();
        });

        it('ENCERRAR_CONTRATO: a loja sai do grupo e o contrato dela é encerrado na data informada', async () => {
            const dataRescisao = new Date('2026-12-31');

            await service.atualizar(1, { idsImoveis: [1, 2], decisoesDeSaida: { '3': 'ENCERRAR_CONTRATO' }, dataRescisao });

            expect(prisma.imovel.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { idGrupo: null } }));
            expect(contratosService.encerrarContratoDoImovel).toHaveBeenCalledWith(3, dataRescisao);
        });

        it('loja que sai SEM contrato ativo não exige decisão', async () => {
            contratosService.buscarContratoAtivoDoImovel.mockResolvedValue(null);

            await expect(service.atualizar(1, { idsImoveis: [1, 2] })).resolves.toBeDefined();
            expect(contratosService.encerrarContratoDoImovel).not.toHaveBeenCalled();
        });

        it('só mudar o nome não pergunta nada sobre contratos', async () => {
            await service.atualizar(1, { nome: 'Novo nome' });

            expect(contratosService.buscarContratoAtivoDoImovel).not.toHaveBeenCalled();
        });
    });

    describe('encerrar todos os contratos do grupo', () => {
        it('rescinde cada contrato uma vez só, mesmo o compartilhado por duas lojas', async () => {
            const resultado = await service.encerrarTodosOsContratos(1, new Date('2026-12-31'));

            expect(contratosService.rescindir).toHaveBeenCalledTimes(2);
            expect(contratosService.rescindir).toHaveBeenCalledWith(10, new Date('2026-12-31'));
            expect(contratosService.rescindir).toHaveBeenCalledWith(11, new Date('2026-12-31'));
            expect(resultado).toEqual({ contratosEncerrados: 2 });
        });

        it('404 para grupo inexistente', async () => {
            prisma.grupoimovel.findUnique.mockResolvedValue(null);

            await expect(service.encerrarTodosOsContratos(9)).rejects.toThrow(NotFoundException);
        });
    });

    describe('apagar o grupo', () => {
        it('por padrão só desfaz o grupo: os contratos continuam como estão', async () => {
            await service.excluir(1);

            expect(prisma.grupoimovel.delete).toHaveBeenCalledWith({ where: { id: 1 } });
            expect(contratosService.rescindir).not.toHaveBeenCalled();
        });

        it('com encerrarContratos, desfaz o grupo e rescinde os contratos dos imóveis dele', async () => {
            await service.excluir(1, { encerrarContratos: true });

            expect(prisma.grupoimovel.delete).toHaveBeenCalled();
            expect(contratosService.rescindir).toHaveBeenCalledTimes(2);
        });
    });

    it('a página do grupo traz os contratos ativos, com todos os imóveis que cada um cobre', async () => {
        prisma.grupoimovel.findUnique.mockResolvedValue({
            id: 1, nome: 'Lojas Centro',
            imovel: [{ id: 1, inscricaoiptu: [], inscricaobombeiro: [] }, { id: 2, inscricaoiptu: [], inscricaobombeiro: [] }],
        });
        prisma.contratolocacao.findMany.mockResolvedValue([
            { id: BigInt(10), nome: 'Contrato Lojas 1 e 2', idImovel: 1, idLocador: BigInt(5), idLocatario: BigInt(20), valorAluguel: 5000, dataFim: null, dataReajuste: null, contratoimoveladicional: [{ idImovel: 2 }] },
        ]);

        const grupo = await service.buscarPorId(1);

        expect(grupo.contratosAtivos).toEqual([
            expect.objectContaining({ id: '10', idLocatario: '20', valorAluguel: 5000, idsImoveis: [1, 2] }),
        ]);
    });
    describe('contratos possivelmente duplicados e unificação', () => {
        const contratoDeUmaLoja = (id: number, idImovel: number, idLocatario = 20) => ({
            id: BigInt(id), nome: `Contrato ${id}`, idImovel, idLocador: BigInt(5), idLocatario: BigInt(idLocatario),
            valorAluguel: 2500, dataFim: null, dataReajuste: null, contratoimoveladicional: [],
        });

        beforeEach(() => {
            prisma.grupoimovel.findUnique.mockResolvedValue({
                id: 1, nome: 'Lojas Centro',
                imovel: [1, 2, 3].map((id) => ({ id, inscricaoiptu: [], inscricaobombeiro: [] })),
            });
            contratosService.unificarContratos = jest.fn().mockResolvedValue({});
        });

        it('avisa quando duas lojas têm contrato ativo do mesmo locatário, com o que ficaria para trás em cada um', async () => {
            prisma.contratolocacao.findMany.mockImplementation(async (args: any) => {
                if (args.select?._count) {
                    return [
                        { id: BigInt(10), _count: { locatarioadicional: 0, aditivocontrato: 1, despesa: 3 } },
                        { id: BigInt(11), _count: { locatarioadicional: 0, aditivocontrato: 0, despesa: 0 } },
                    ];
                }
                if (args.where?.contratoDigitalizado) return [{ id: BigInt(10) }];
                return [contratoDeUmaLoja(10, 1), contratoDeUmaLoja(11, 2), contratoDeUmaLoja(12, 3, 99)];
            });

            const grupo = await service.buscarPorId(1);

            expect(grupo.contratosPossivelmenteDuplicados).toEqual([
                {
                    idLocatario: '20',
                    contratos: [
                        expect.objectContaining({ id: '10', idImovel: 1, temPdf: true, aditivosAtivos: 1, despesasPagas: 3 }),
                        expect.objectContaining({ id: '11', idImovel: 2, temPdf: false, aditivosAtivos: 0, despesasPagas: 0 }),
                    ],
                },
            ]);
        });

        it('não avisa quando cada loja tem um locatário diferente, nem consulta os detalhes', async () => {
            prisma.contratolocacao.findMany.mockResolvedValue([contratoDeUmaLoja(10, 1, 20), contratoDeUmaLoja(11, 2, 21)]);

            const grupo = await service.buscarPorId(1);

            expect(grupo.contratosPossivelmenteDuplicados).toEqual([]);
            expect(prisma.contratolocacao.findMany).toHaveBeenCalledTimes(1);
        });

        it('unifica contratos das lojas do grupo, delegando ao serviço de contratos', async () => {
            jest.spyOn(service, 'buscarPorId').mockResolvedValue({} as any);
            prisma.imovel.findMany.mockResolvedValue([{ id: 1 }, { id: 2 }]);
            prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(10), idImovel: 1 }, { id: BigInt(11), idImovel: 2 }]);

            await service.unificarContratos(1, { idContratoQueFica: '10', idsContratosDuplicados: ['11'] });

            expect(contratosService.unificarContratos).toHaveBeenCalledWith(10, [11]);
        });

        it('recusa contrato de loja que não é deste grupo, sem unificar nada', async () => {
            prisma.imovel.findMany.mockResolvedValue([{ id: 1 }]);
            prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(10), idImovel: 1 }, { id: BigInt(11), idImovel: 77 }]);

            await expect(service.unificarContratos(1, { idContratoQueFica: '10', idsContratosDuplicados: ['11'] })).rejects.toThrow('não é de um imóvel deste grupo');
            expect(contratosService.unificarContratos).not.toHaveBeenCalled();
        });
    });
});
