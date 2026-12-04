import { BadRequestException, ConflictException } from '@nestjs/common';
import { ImoveisService } from './imoveis.service';

describe('ImoveisService - regras de partilha de posse', () => {
    let service: ImoveisService;
    let prisma: any;

    beforeEach(() => {
        prisma = {
            imovel: {
                create: jest.fn().mockResolvedValue({ id: 1, propriedadeimovel: [] }),
                findUnique: jest.fn().mockResolvedValue({ id: 1, propriedadeimovel: [] }),
                findMany: jest.fn().mockResolvedValue([]),
                update: jest.fn().mockResolvedValue({ id: 1, propriedadeimovel: [] }),
            },
            propriedadeimovel: {
                deleteMany: jest.fn(),
                createMany: jest.fn(),
                findMany: jest.fn().mockResolvedValue([]),
            },
            inscricaoiptu: {
                deleteMany: jest.fn(),
                createMany: jest.fn(),
                findFirst: jest.fn().mockResolvedValue(null), // nenhuma inscrição de IPTU duplicada
            },
            inscricaobombeiro: {
                deleteMany: jest.fn(),
                createMany: jest.fn(),
            },
            // Usado por reatribuirRepresentanteSeNecessario (chamado dentro de atualizar()) — sem
            // nenhum contrato ATIVO mockado aqui, ele só confirma "nada a reatribuir" e retorna cedo.
            contratolocacao: {
                findFirst: jest.fn().mockResolvedValue(null),
                update: jest.fn(),
            },
            $transaction: jest.fn(),
        };
        prisma.$transaction.mockImplementation((fn: any) => fn(prisma));

        service = new ImoveisService(prisma, {} as any);
    });

    const dadosBase: any = { inscricoesIPTU: ['1'], metragem: 10, endereco: {} };

    it('aceita soma exatamente 100', async () => {
        await expect(
            service.atualizar(1, {
                proprietarios: [
                    { idLocador: 1, percentualParticipacao: 60 },
                    { idLocador: 2, percentualParticipacao: 40 },
                ],
            } as any),
        ).resolves.toBeDefined();
        expect(prisma.propriedadeimovel.createMany).toHaveBeenCalled();
    });

    it('aceita soma menor que 100', async () => {
        await expect(
            service.atualizar(1, {
                proprietarios: [{ idLocador: 1, percentualParticipacao: 99.99 }],
            } as any),
        ).resolves.toBeDefined();
    });

    it('aceita frações que somam 100 apesar do ponto flutuante', async () => {
        await expect(
            service.atualizar(1, {
                proprietarios: [
                    { idLocador: 1, percentualParticipacao: 33.33 },
                    { idLocador: 2, percentualParticipacao: 33.33 },
                    { idLocador: 3, percentualParticipacao: 33.34 },
                ],
            } as any),
        ).resolves.toBeDefined();
    });

    it('rejeita soma acima de 100 sem alterar o banco', async () => {
        await expect(
            service.atualizar(1, {
                proprietarios: [
                    { idLocador: 1, percentualParticipacao: 60 },
                    { idLocador: 2, percentualParticipacao: 40.01 },
                ],
            } as any),
        ).rejects.toThrow(BadRequestException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejeita o mesmo locador duas vezes no mesmo imóvel', async () => {
        await expect(
            service.atualizar(1, {
                proprietarios: [
                    { idLocador: 1, percentualParticipacao: 30 },
                    { idLocador: 1, percentualParticipacao: 30 },
                ],
            } as any),
        ).rejects.toThrow(BadRequestException);
    });

    it('aplica a mesma regra na criação', async () => {
        await expect(
            service.criar({
                ...dadosBase,
                proprietarios: [
                    { idLocador: 1, percentualParticipacao: 70 },
                    { idLocador: 2, percentualParticipacao: 40 },
                ],
            }),
        ).rejects.toThrow(BadRequestException);
        expect(prisma.imovel.create).not.toHaveBeenCalled();
    });

    it('não valida nada quando proprietarios não é enviado no PATCH', async () => {
        await service.atualizar(1, { metragem: 20 } as any);
        expect(prisma.propriedadeimovel.deleteMany).not.toHaveBeenCalled();
    });

    it('cria mais de uma inscrição de IPTU e de Bombeiro junto com o imóvel', async () => {
        await service.criar({
            ...dadosBase,
            inscricoesIPTU: ['IPTU-1', 'IPTU-2'],
            inscricoesBombeiro: ['BOMB-1', 'BOMB-2'],
        });

        expect(prisma.imovel.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    inscricaoiptu: { create: [{ numero: 'IPTU-1' }, { numero: 'IPTU-2' }] },
                    inscricaobombeiro: { create: [{ numero: 'BOMB-1' }, { numero: 'BOMB-2' }] },
                }),
            }),
        );
    });

    it('recusa (409) uma inscrição de IPTU que já está cadastrada em outro imóvel, dizendo onde', async () => {
        prisma.inscricaoiptu.findFirst.mockResolvedValue({
            numero: 'IPTU-1',
            idImovel: 7,
            imovel: { endereco: { rua: 'Rua das Flores', numero: '12' } },
        });

        const tentativa = service.criar({ ...dadosBase, inscricoesIPTU: ['IPTU-1'] });

        await expect(tentativa).rejects.toThrow(ConflictException);
        await expect(tentativa).rejects.toThrow('imóvel #7 (Rua das Flores, 12)');
        expect(prisma.imovel.create).not.toHaveBeenCalled();
    });

    it('recusa a mesma inscrição de IPTU informada duas vezes no mesmo cadastro', async () => {
        await expect(service.criar({ ...dadosBase, inscricoesIPTU: ['IPTU-1', 'IPTU-1'] })).rejects.toThrow(BadRequestException);
        expect(prisma.inscricaoiptu.findFirst).not.toHaveBeenCalled();
    });

    it('na edição, ignora as inscrições do próprio imóvel ao procurar duplicatas', async () => {
        await service.atualizar(1, { inscricoesIPTU: ['IPTU-1'] } as any);

        expect(prisma.inscricaoiptu.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { numero: { in: ['IPTU-1'] }, idImovel: { not: 1 } } }),
        );
    });

    it('substitui as inscrições de IPTU no PATCH, permitindo excluir uma delas', async () => {
        await service.atualizar(1, { inscricoesIPTU: ['IPTU-1'] } as any);

        expect(prisma.inscricaoiptu.deleteMany).toHaveBeenCalledWith({ where: { idImovel: 1 } });
        expect(prisma.inscricaoiptu.createMany).toHaveBeenCalledWith({
            data: [{ idImovel: 1, numero: 'IPTU-1' }],
        });
    });

    it('esvazia as inscrições de Bombeiro no PATCH quando a lista enviada é vazia', async () => {
        await service.atualizar(1, { inscricoesBombeiro: [] } as any);

        expect(prisma.inscricaobombeiro.deleteMany).toHaveBeenCalledWith({ where: { idImovel: 1 } });
        expect(prisma.inscricaobombeiro.createMany).not.toHaveBeenCalled();
    });

    it('listarPorLocador filtra pelos vínculos do locador e serializa o BigInt', async () => {
        prisma.imovel.findMany.mockResolvedValue([
            { id: 1, propriedadeimovel: [{ id: 1, idLocador: BigInt(7), percentualParticipacao: '50.00' }] },
        ]);

        const resultado = await service.listarPorLocador(7);

        expect(prisma.imovel.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { propriedadeimovel: { some: { idLocador: BigInt(7) } } },
            }),
        );
        expect(resultado[0].propriedadeimovel[0].idLocador).toBe('7');
    });

    it('listarTodos sem status esconde os imóveis inativados', async () => {
        await service.listarTodos();

        expect(prisma.imovel.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { status: { not: 'INATIVO' } },
            }),
        );
    });

    it('listarTodos com status=INATIVO traz só os inativados', async () => {
        await service.listarTodos('INATIVO');

        expect(prisma.imovel.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { status: 'INATIVO' },
            }),
        );
    });

    it('reativar volta o status para DISPONIVEL', async () => {
        await service.reativar(1);

        expect(prisma.imovel.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 1 },
                data: { status: 'DISPONIVEL' },
            }),
        );
    });

    it('reativar propaga 404 quando o imóvel não existe', async () => {
        prisma.imovel.findUnique.mockResolvedValueOnce(null);

        await expect(service.reativar(999)).rejects.toThrow('não encontrado');
        expect(prisma.imovel.update).not.toHaveBeenCalled();
    });
});
