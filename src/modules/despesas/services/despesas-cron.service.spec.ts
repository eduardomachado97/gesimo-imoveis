import { DespesasCronService } from './despesas-cron.service';

// Achado real que motivou este teste: o aluguel USADO num mês só é pago (vencimento) no mês
// SEGUINTE — a despesa gerada automaticamente precisa separar competência (mês de referência) de
// dataVencimento, e a trava de duplicata precisa olhar pra competência, não mais pro vencimento.
describe('DespesasCronService.gerarAlugueisMensais', () => {
    let service: DespesasCronService;
    let prisma: any;

    beforeEach(() => {
        prisma = {
            contratolocacao: { findMany: jest.fn() },
            despesa: { findFirst: jest.fn(), create: jest.fn() },
        };
        service = new DespesasCronService(prisma);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('cria a despesa com competência no mês atual e vencimento no dia 10 do mês SEGUINTE', async () => {
        jest.useFakeTimers().setSystemTime(new Date(2026, 5, 15)); // 15/06/2026 (mês local, sem fuso envolvido)
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(1), valorAluguel: 1000 }]);
        prisma.despesa.findFirst.mockResolvedValue(null); // ainda não existe

        await service.gerarAlugueisMensais();

        expect(prisma.despesa.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                competencia: new Date(2026, 5, 1), // 1º de junho
                dataVencimento: new Date(2026, 6, 10), // 10 de julho
                tipo: 'ALUGUEL',
            }),
        });
    });

    it('rola o ano corretamente quando o mês atual é dezembro', async () => {
        jest.useFakeTimers().setSystemTime(new Date(2026, 11, 20)); // 20/12/2026
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(1), valorAluguel: 1000 }]);
        prisma.despesa.findFirst.mockResolvedValue(null);

        await service.gerarAlugueisMensais();

        expect(prisma.despesa.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                competencia: new Date(2026, 11, 1), // dezembro/2026
                dataVencimento: new Date(2027, 0, 10), // janeiro/2027
            }),
        });
    });

    it('a trava de duplicata verifica pela COMPETÊNCIA, não pelo vencimento', async () => {
        jest.useFakeTimers().setSystemTime(new Date(2026, 5, 15));
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(1), valorAluguel: 1000 }]);
        prisma.despesa.findFirst.mockResolvedValue(null);

        await service.gerarAlugueisMensais();

        expect(prisma.despesa.findFirst).toHaveBeenCalledWith({
            where: {
                idContratoLocacao: BigInt(1),
                tipo: 'ALUGUEL',
                competencia: new Date(2026, 5, 1),
            },
        });
    });

    it('não cria uma segunda despesa quando já existe uma para a competência atual', async () => {
        jest.useFakeTimers().setSystemTime(new Date(2026, 5, 15));
        prisma.contratolocacao.findMany.mockResolvedValue([{ id: BigInt(1), valorAluguel: 1000 }]);
        prisma.despesa.findFirst.mockResolvedValue({ id: BigInt(99) }); // já existe

        await service.gerarAlugueisMensais();

        expect(prisma.despesa.create).not.toHaveBeenCalled();
    });
});
