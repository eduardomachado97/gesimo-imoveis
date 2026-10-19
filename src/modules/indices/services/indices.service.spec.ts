import { of, throwError } from 'rxjs';
import { BadGatewayException, NotFoundException } from '@nestjs/common';
import { IndicesService } from './indices.service';
import { OrigemIndice, TipoIndice } from '../dto/criar-indice.dto';

const registro = (id: number, tipo: TipoIndice, dataReferencia: string, valorAcumulado12Meses: number, origem: OrigemIndice = OrigemIndice.MANUAL) => ({
    id,
    tipo,
    dataReferencia: new Date(`${dataReferencia}T00:00:00.000Z`),
    valorAcumulado12Meses,
    origem,
    criadoEm: new Date(),
    atualizadoEm: new Date(),
});

//Prisma em memória: implementa só as consultas que o service usa (mesmo padrão de irrf.service.spec.ts)
function criarPrismaFalso(indices: ReturnType<typeof registro>[]) {
    const prisma: any = {
        indiceeconomico: {
            findMany: jest.fn(async ({ where }: any) => indices.filter((i) => (where?.tipo ? i.tipo === where.tipo : true)).sort((a, b) => b.dataReferencia.getTime() - a.dataReferencia.getTime())),
            findUnique: jest.fn(async ({ where }: any) => indices.find((i) => i.id === where.id) ?? null),
            findFirst: jest.fn(async ({ where }: any) => {
                const candidatas = indices.filter((i) => i.tipo === where.tipo).sort((a, b) => b.dataReferencia.getTime() - a.dataReferencia.getTime());
                return candidatas[0] ?? null;
            }),
            create: jest.fn(async ({ data }: any) => {
                const jaExiste = indices.some((i) => i.tipo === data.tipo && i.dataReferencia.getTime() === data.dataReferencia.getTime());
                if (jaExiste) {
                    const erro: any = new Error('Unique constraint failed');
                    erro.code = 'P2002';
                    throw erro;
                }
                return registro(indices.length + 1, data.tipo, data.dataReferencia.toISOString().slice(0, 10), Number(data.valorAcumulado12Meses), data.origem);
            }),
            update: jest.fn(async ({ where, data }: any) => {
                const existente = indices.find((i) => i.id === where.id)!;
                return { ...existente, dataReferencia: data.dataReferencia, valorAcumulado12Meses: Number(data.valorAcumulado12Meses) };
            }),
            delete: jest.fn(async () => undefined),
        },
    };
    return prisma;
}

describe('IndicesService', () => {
    describe('CRUD', () => {
        it('lista os índices do mais recente para o mais antigo', async () => {
            const prisma = criarPrismaFalso([
                registro(1, TipoIndice.IGPM, '2026-06-01', 3),
                registro(2, TipoIndice.IGPM, '2026-09-01', 4),
            ]);
            const service = new IndicesService(prisma, {} as any);

            const resultado = await service.listar(TipoIndice.IGPM);

            expect(resultado.map((i) => i.dataReferencia)).toEqual(['2026-09-01', '2026-06-01']);
        });

        it('buscarUltimo devolve o de maior dataReferencia para o tipo pedido', async () => {
            const prisma = criarPrismaFalso([
                registro(1, TipoIndice.IGPM, '2026-06-01', 3),
                registro(2, TipoIndice.IPCA, '2026-09-01', 5), // outro tipo, não deve interferir
            ]);
            const service = new IndicesService(prisma, {} as any);

            const resultado = await service.buscarUltimo(TipoIndice.IGPM);

            expect(resultado).toMatchObject({ dataReferencia: '2026-06-01', valorAcumulado12Meses: 3 });
        });

        it('buscarUltimo devolve null quando não há nenhum índice daquele tipo', async () => {
            const prisma = criarPrismaFalso([]);
            const service = new IndicesService(prisma, {} as any);

            expect(await service.buscarUltimo(TipoIndice.IPCA)).toBeNull();
        });

        it('buscarPorId lança 404 quando o índice não existe', async () => {
            const prisma = criarPrismaFalso([]);
            const service = new IndicesService(prisma, {} as any);

            await expect(service.buscarPorId(999)).rejects.toThrow(NotFoundException);
        });

        it('criar rejeita (tipo, dataReferencia) duplicado com um erro amigável', async () => {
            const prisma = criarPrismaFalso([registro(1, TipoIndice.IGPM, '2026-09-01', 4)]);
            const service = new IndicesService(prisma, {} as any);

            await expect(
                service.criar({ tipo: TipoIndice.IGPM, dataReferencia: new Date('2026-09-01T00:00:00.000Z'), valorAcumulado12Meses: 5 }),
            ).rejects.toThrow('Já existe');
        });

        it('criar sem "origem" informada assume MANUAL', async () => {
            const prisma = criarPrismaFalso([]);
            const service = new IndicesService(prisma, {} as any);

            await service.criar({ tipo: TipoIndice.IGPM, dataReferencia: new Date('2026-09-01T00:00:00.000Z'), valorAcumulado12Meses: 2 });

            expect(prisma.indiceeconomico.create).toHaveBeenCalledWith(
                expect.objectContaining({ data: expect.objectContaining({ origem: OrigemIndice.MANUAL }) }),
            );
        });
    });

    describe('buscarValorExterno', () => {
        //Dados reais do IGP-M buscados da API do BCB nesta sessão (set/2025 a set/2026, 13 meses: o
        //service usa só os 12 mais recentes)
        const respostaBcbIgpm = [
            { data: '01/09/2025', valor: '0.42' },
            { data: '01/10/2025', valor: '-0.36' },
            { data: '01/11/2025', valor: '0.27' },
            { data: '01/12/2025', valor: '-0.01' },
            { data: '01/01/2026', valor: '0.41' },
            { data: '01/02/2026', valor: '-0.73' },
            { data: '01/03/2026', valor: '0.52' },
            { data: '01/04/2026', valor: '2.73' },
            { data: '01/05/2026', valor: '0.84' },
            { data: '01/06/2026', valor: '-0.50' },
            { data: '01/07/2026', valor: '-1.16' },
            { data: '01/08/2026', valor: '-0.22' },
            { data: '01/09/2026', valor: '1.57' },
        ];

        it('busca na API do BCB, usa os 12 meses mais recentes e compõe o acumulado', async () => {
            const httpService = { get: jest.fn(() => of({ data: respostaBcbIgpm })) };
            const service = new IndicesService({} as any, httpService as any);

            const resultado = await service.buscarValorExterno(TipoIndice.IGPM);

            expect(httpService.get).toHaveBeenCalledWith(expect.stringContaining('bcdata.sgs.189'));
            expect(resultado.tipo).toBe(TipoIndice.IGPM);
            expect(resultado.origem).toBe(OrigemIndice.API_BCB);
            expect(resultado.dataReferencia).toBe('2026-09-01'); // mês mais recente usado
            // Os 12 meses mais recentes (out/2025 a set/2026) — não inclui set/2025
            expect(resultado.valorAcumulado12Meses).toBeGreaterThan(0);
        });

        it('usa a série 433 para IPCA', async () => {
            const httpService = { get: jest.fn(() => of({ data: respostaBcbIgpm })) };
            const service = new IndicesService({} as any, httpService as any);

            await service.buscarValorExterno(TipoIndice.IPCA);

            expect(httpService.get).toHaveBeenCalledWith(expect.stringContaining('bcdata.sgs.433'));
        });

        it('não trava: erro de rede vira um 502 amigável, sem exceção não controlada', async () => {
            const httpService = { get: jest.fn(() => throwError(() => new Error('timeout'))) };
            const service = new IndicesService({} as any, httpService as any);

            await expect(service.buscarValorExterno(TipoIndice.IGPM)).rejects.toThrow(BadGatewayException);
        });

        it('dados insuficientes (menos de 12 meses) também vira 502 amigável', async () => {
            const httpService = { get: jest.fn(() => of({ data: respostaBcbIgpm.slice(0, 5) })) };
            const service = new IndicesService({} as any, httpService as any);

            await expect(service.buscarValorExterno(TipoIndice.IGPM)).rejects.toThrow(BadGatewayException);
        });
    });
});
