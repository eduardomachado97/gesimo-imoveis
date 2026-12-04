import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ContratosService } from './contratos.service';

describe('ContratosService - aditivos e exclusão lógica', () => {
    let service: ContratosService;
    let prisma: any;

    const arquivo: any = { buffer: Buffer.from('%PDF-aditivo') };
    const dadosValidos: any = { dataInicio: new Date('2026-08-01'), dataFim: new Date('2027-08-01') };
    const fimOriginal = new Date('2026-07-31');

    beforeEach(() => {
        prisma = {
            contratolocacao: {
                findUnique: jest.fn().mockResolvedValue({ status: 'ATIVO', dataFim: fimOriginal, dataFimOriginal: null, idImovel: 7 }),
                update: jest.fn().mockResolvedValue({}),
                findMany: jest.fn().mockResolvedValue([]),
            },
            aditivocontrato: {
                create: jest.fn().mockResolvedValue({ id: BigInt(5), idContrato: BigInt(1), ...dadosValidos }),
                update: jest.fn().mockResolvedValue({ id: BigInt(5), idContrato: BigInt(1), ...dadosValidos }),
                findFirst: jest.fn(),
                delete: jest.fn().mockResolvedValue({}),
            },
            imovel: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            $transaction: jest.fn(),
        };
        prisma.imovel.findMany = jest.fn().mockResolvedValue([{ id: 7, status: 'DISPONIVEL' }]);
        prisma.$transaction.mockImplementation((arg: any) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg)));

        service = new ContratosService(prisma);
    });

    describe('cadastro', () => {
        it('cadastra o aditivo e devolve os IDs como string, sem o PDF', async () => {
            const resultado = await service.criarAditivo(1, dadosValidos, arquivo);

            expect(resultado.id).toBe('5');
            expect(resultado.idContrato).toBe('1');
            expect(prisma.aditivocontrato.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ idContrato: BigInt(1), prorrogacao: false, arquivo: expect.any(Buffer) }),
                    omit: { arquivo: true },
                }),
            );
        });

        it('recusa sem arquivo, com datas invertidas, contrato inexistente ou não ATIVO', async () => {
            await expect(service.criarAditivo(1, dadosValidos, undefined as any)).rejects.toThrow(BadRequestException);
            await expect(
                service.criarAditivo(1, { dataInicio: new Date('2027-08-01'), dataFim: new Date('2026-08-01') } as any, arquivo),
            ).rejects.toThrow(BadRequestException);

            prisma.contratolocacao.findUnique.mockResolvedValue(null);
            await expect(service.criarAditivo(1, dadosValidos, arquivo)).rejects.toThrow(NotFoundException);

            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'ENCERRADO' });
            await expect(service.criarAditivo(1, dadosValidos, arquivo)).rejects.toThrow(BadRequestException);
            expect(prisma.aditivocontrato.create).not.toHaveBeenCalled();
        });

        it('aceita aditivo de um dia só (início igual ao fim)', async () => {
            const mesmoDia: any = { dataInicio: new Date('2026-08-01'), dataFim: new Date('2026-08-01') };

            await expect(service.criarAditivo(1, mesmoDia, arquivo)).resolves.toBeDefined();
        });
    });

    describe('prorrogação da vigência do contrato', () => {
        it('aditivo comum não mexe no dataFim do contrato', async () => {
            prisma.aditivocontrato.findFirst.mockResolvedValue(null); // nenhuma prorrogação vigente

            await service.criarAditivo(1, dadosValidos, arquivo);

            expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
        });

        it('aditivo de prorrogação passa o dataFim dele ao contrato e guarda o fim original', async () => {
            prisma.aditivocontrato.findFirst.mockResolvedValue({ dataFim: dadosValidos.dataFim });

            await service.criarAditivo(1, { ...dadosValidos, prorrogacao: true }, arquivo);

            expect(prisma.aditivocontrato.findFirst).toHaveBeenCalledWith(
                expect.objectContaining({ where: { idContrato: BigInt(1), status: 'ATIVO', prorrogacao: true }, orderBy: { id: 'desc' } }),
            );
            expect(prisma.contratolocacao.update).toHaveBeenCalledWith({
                where: { id: BigInt(1) },
                data: { dataFim: dadosValidos.dataFim, dataFimOriginal: fimOriginal },
            });
        });

        it('segunda prorrogação preserva o fim original da primeira (não o fim já prorrogado)', async () => {
            const fimPrimeiraProrrogacao = new Date('2027-08-01');
            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'ATIVO', dataFim: fimPrimeiraProrrogacao, dataFimOriginal: fimOriginal });
            prisma.aditivocontrato.findFirst.mockResolvedValue({ dataFim: new Date('2028-08-01') });

            await service.criarAditivo(1, { ...dadosValidos, prorrogacao: true }, arquivo);

            expect(prisma.contratolocacao.update).toHaveBeenCalledWith({
                where: { id: BigInt(1) },
                data: { dataFim: new Date('2028-08-01'), dataFimOriginal: fimOriginal },
            });
        });

        it('sem nenhuma prorrogação vigente, o contrato volta ao fim original', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'ATIVO', dataFim: new Date('2027-08-01'), dataFimOriginal: fimOriginal });
            prisma.aditivocontrato.findFirst
                .mockResolvedValueOnce({ id: BigInt(5) }) // buscarAditivoDoContrato
                .mockResolvedValueOnce(null); // nenhuma prorrogação restante

            await service.inativarAditivo(1, 5);

            expect(prisma.aditivocontrato.update).toHaveBeenCalledWith({ where: { id: BigInt(5) }, data: { status: 'INATIVO' } });
            expect(prisma.contratolocacao.update).toHaveBeenCalledWith({
                where: { id: BigInt(1) },
                data: { dataFim: fimOriginal, dataFimOriginal: null },
            });
        });

        it('contrato que não está ATIVO não é recalculado ao apagar aditivo', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'ENCERRADO', dataFim: new Date('2027-01-01'), dataFimOriginal: fimOriginal });
            prisma.aditivocontrato.findFirst.mockResolvedValueOnce({ id: BigInt(5) });

            await service.removerAditivoDefinitivo(1, 5);

            expect(prisma.aditivocontrato.delete).toHaveBeenCalledWith({ where: { id: BigInt(5) } });
            expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
        });
    });

    describe('edição', () => {
        it('só troca o PDF quando um arquivo novo é enviado', async () => {
            prisma.aditivocontrato.findFirst.mockResolvedValue({ dataInicio: dadosValidos.dataInicio, dataFim: dadosValidos.dataFim });

            await service.atualizarAditivo(1, 5, { dataFim: new Date('2027-09-01') } as any);

            const dadosAtualizados = prisma.aditivocontrato.update.mock.calls[0][0].data;
            expect(dadosAtualizados).toEqual({ dataFim: new Date('2027-09-01') });
            expect(dadosAtualizados).not.toHaveProperty('arquivo');
        });

        it('substitui o PDF quando enviado e permite desmarcar a prorrogação', async () => {
            prisma.aditivocontrato.findFirst.mockResolvedValue({ dataInicio: dadosValidos.dataInicio, dataFim: dadosValidos.dataFim });

            await service.atualizarAditivo(1, 5, { prorrogacao: false } as any, arquivo);

            const dadosAtualizados = prisma.aditivocontrato.update.mock.calls[0][0].data;
            expect(dadosAtualizados.prorrogacao).toBe(false);
            expect(dadosAtualizados.arquivo).toBeInstanceOf(Buffer);
        });

        it('valida o período combinando o que veio com o que já estava gravado', async () => {
            prisma.aditivocontrato.findFirst.mockResolvedValue({ dataInicio: dadosValidos.dataInicio, dataFim: dadosValidos.dataFim });

            await expect(service.atualizarAditivo(1, 5, { dataInicio: new Date('2030-01-01') } as any)).rejects.toThrow(BadRequestException);
        });

        it('recusa editar aditivo de contrato não ATIVO e 404 para aditivo inexistente ou apagado', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'ENCERRADO' });
            await expect(service.atualizarAditivo(1, 5, {} as any)).rejects.toThrow(BadRequestException);

            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'ATIVO' });
            prisma.aditivocontrato.findFirst.mockResolvedValue(null);
            await expect(service.atualizarAditivo(1, 5, {} as any)).rejects.toThrow(NotFoundException);
        });
    });

    describe('download', () => {
        it('baixa o PDF só quando o aditivo pertence ao contrato informado', async () => {
            prisma.aditivocontrato.findFirst.mockResolvedValue({ arquivo: Buffer.from('%PDF-aditivo') });

            const buffer = await service.baixarArquivoAditivo(1, 5);

            expect(buffer.toString()).toBe('%PDF-aditivo');
            expect(prisma.aditivocontrato.findFirst).toHaveBeenCalledWith(
                expect.objectContaining({ where: { id: BigInt(5), idContrato: BigInt(1) } }),
            );
        });

        it('devolve 404 ao baixar aditivo de outro contrato ou inexistente', async () => {
            prisma.aditivocontrato.findFirst.mockResolvedValue(null);

            await expect(service.baixarArquivoAditivo(1, 99)).rejects.toThrow(NotFoundException);
        });
    });

    describe('exclusão lógica do contrato', () => {
        it('marca INATIVO e devolve o imóvel a DISPONIVEL quando estava ALUGADO', async () => {
            await service.inativar(1);

            expect(prisma.contratolocacao.update).toHaveBeenCalledWith({
                where: { id: BigInt(1) },
                data: { status: 'INATIVO', statusAnteriorInativacao: 'ATIVO' },
            });
            expect(prisma.imovel.updateMany).toHaveBeenCalledWith({
                where: { id: { in: [7] }, status: 'ALUGADO' },
                data: { status: 'DISPONIVEL' },
            });
        });

        it('não mexe no imóvel ao apagar contrato que já estava encerrado', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'ENCERRADO', idImovel: 7 });

            await service.inativar(1);

            expect(prisma.contratolocacao.update).toHaveBeenCalled();
            expect(prisma.imovel.updateMany).not.toHaveBeenCalled();
        });

        it('é idempotente e devolve 404 para contrato inexistente', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'INATIVO', idImovel: 7 });
            await service.inativar(1);
            expect(prisma.contratolocacao.update).not.toHaveBeenCalled();

            prisma.contratolocacao.findUnique.mockResolvedValue(null);
            await expect(service.inativar(1)).rejects.toThrow(NotFoundException);
        });
    });

    describe('listagem de contratos apagados', () => {
        it('só traz os apagados com status=INATIVO explícito; sem ele, esconde-os', async () => {
            await service.listarTodos({ status: 'INATIVO' });
            expect(prisma.contratolocacao.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { status: 'INATIVO', AND: [] } }));

            await service.listarTodos({ status: 'ATIVO' }); // ATIVO restringe a esses (usado para contar contratos vigentes)
            expect(prisma.contratolocacao.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { status: 'ATIVO', AND: [] } }));

            await service.listarTodos({ status: 'ENCERRADO' }); // qualquer outro valor não revela os apagados
            expect(prisma.contratolocacao.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { status: { not: 'INATIVO' }, AND: [] } }));
        });
    });

    describe('reativação do contrato (ADMIN)', () => {
        const contratoApagado = (statusAnterior: string | null) => ({
            status: 'INATIVO',
            idImovel: 7,
            statusAnteriorInativacao: statusAnterior,
            dataFim: fimOriginal,
            dataFimOriginal: null,
            idLocador: BigInt(1),
            idLocatario: BigInt(2),
            id: BigInt(1),
        });

        it('reativa contrato que era ATIVO: imóvel volta a ALUGADO e o status anterior é limpo', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoApagado('ATIVO'));
            prisma.contratolocacao.update.mockResolvedValue({ ...contratoApagado('ATIVO'), status: 'ATIVO' });
            prisma.aditivocontrato.findFirst.mockResolvedValue(null);

            const resultado = await service.reativar(1);

            expect(prisma.imovel.updateMany).toHaveBeenCalledWith({ where: { id: { in: [7] } }, data: { status: 'ALUGADO' } });
            expect(prisma.contratolocacao.update).toHaveBeenCalledWith(
                expect.objectContaining({ data: { status: 'ATIVO', statusAnteriorInativacao: null } }),
            );
            expect(resultado.id).toBe('1');
        });

        it('recusa reativar contrato ATIVO se o imóvel já não está DISPONIVEL e não altera nada', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoApagado('ATIVO'));
            prisma.imovel.findMany.mockResolvedValue([{ id: 7, status: 'ALUGADO' }]);

            await expect(service.reativar(1)).rejects.toThrow(BadRequestException);
            expect(prisma.imovel.updateMany).not.toHaveBeenCalled();
            expect(prisma.contratolocacao.update).not.toHaveBeenCalled();
        });

        it('contrato que era ENCERRADO volta ENCERRADO sem mexer no imóvel', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoApagado('ENCERRADO'));
            prisma.contratolocacao.update.mockResolvedValue({ ...contratoApagado('ENCERRADO'), status: 'ENCERRADO' });

            await service.reativar(1);

            expect(prisma.imovel.findMany).not.toHaveBeenCalled();
            expect(prisma.imovel.updateMany).not.toHaveBeenCalled();
            expect(prisma.contratolocacao.update).toHaveBeenCalledWith(
                expect.objectContaining({ data: { status: 'ENCERRADO', statusAnteriorInativacao: null } }),
            );
        });

        it('sem status anterior gravado, volta como ENCERRADO (nunca reocupa o imóvel por engano)', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue(contratoApagado(null));
            prisma.contratolocacao.update.mockResolvedValue({ ...contratoApagado(null), status: 'ENCERRADO' });

            await service.reativar(1);

            expect(prisma.imovel.updateMany).not.toHaveBeenCalled();
        });

        it('recusa contrato que não está INATIVO e devolve 404 para inexistente', async () => {
            prisma.contratolocacao.findUnique.mockResolvedValue({ status: 'ATIVO', idImovel: 7, statusAnteriorInativacao: null });
            await expect(service.reativar(1)).rejects.toThrow(BadRequestException);

            prisma.contratolocacao.findUnique.mockResolvedValue(null);
            await expect(service.reativar(1)).rejects.toThrow(NotFoundException);
        });
    });
});
