import { of, throwError } from 'rxjs';
import { NotFoundException } from '@nestjs/common';
import { RecibosLocadorService } from './recibos-locador.service';

describe('RecibosLocadorService', () => {
    let service: RecibosLocadorService;
    let imoveisService: any;
    let contratosService: any;
    let despesasService: any;
    let httpService: any;

    const imovel = {
        id: 1,
        endereco: { rua: 'Rua Buenos Aires', numero: '113' },
        propriedadeimovel: [{ idLocador: '10', percentualParticipacao: 100 }],
    };

    const contratoAtivo = {
        id: '5',
        status: 'ATIVO',
        comissao: 0.05, // 5% — já como fração, mesma convenção do banco (ver FormularioContrato.jsx)
        idLocatario: '20',
    };

    const despesaAluguel = (dataVencimento: string, valor = 1000, status = 'PAGA', dataPagamento = dataVencimento, competencia?: string) => ({
        tipo: 'ALUGUEL',
        status,
        valor,
        dataVencimento,
        competencia,
        dataPagamento: status === 'PAGA' ? dataPagamento : null,
    });

    beforeEach(() => {
        imoveisService = { buscarPorId: jest.fn().mockResolvedValue(imovel) };
        contratosService = { listarTodos: jest.fn().mockResolvedValue([contratoAtivo]) };
        despesasService = { listarDespesas: jest.fn().mockResolvedValue([]) };
        httpService = { get: jest.fn(() => of({ data: null })) };

        service = new RecibosLocadorService(imoveisService, contratosService, despesasService, httpService);
    });

    it('rejeita quando o locador não é proprietário do imóvel', async () => {
        await expect(
            service.montarRecibo(1, 999, new Date('2026-07-01T00:00:00.000Z')),
        ).rejects.toThrow(NotFoundException);
    });

    it('rejeita quando o imóvel não tem contrato ATIVO', async () => {
        contratosService.listarTodos.mockResolvedValue([{ ...contratoAtivo, status: 'ENCERRADO' }]);

        await expect(
            service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z')),
        ).rejects.toThrow('contrato de locação ATIVO');
    });

    it('calcula o repasse a partir da despesa ALUGUEL/PAGA do mês certo', async () => {
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);

        const resultado = await service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.repasse).toMatchObject({ pendente: false, valorBruto: 1000, valorComissao: 50, valorLiquido: 950 });
        expect(resultado.dataPagamento).toBe('2026-07-10');
        expect(resultado.contrato).toMatchObject({ id: '5', idLocatario: '20' });
    });

    it('casa pela COMPETÊNCIA, não pelo mês de vencimento, quando a despesa tem os dois divergentes (vencimento no mês seguinte, prática real da imobiliária)', async () => {
        despesasService.listarDespesas.mockResolvedValue([
            despesaAluguel('2026-07-10', 1000, 'PAGA', '2026-07-10', '2026-06-01'),
        ]);

        const resultado = await service.montarRecibo(1, 10, new Date('2026-06-01T00:00:00.000Z'));

        expect(resultado.repasse).toMatchObject({ pendente: false, valorBruto: 1000 });
    });

    it('ignora despesas de OUTRO mês ou de outro tipo', async () => {
        despesasService.listarDespesas.mockResolvedValue([
            despesaAluguel('2026-06-10', 500), // mês errado
            { tipo: 'CONDOMINIO', status: 'PAGA', valor: 300, dataVencimento: '2026-07-10', dataPagamento: '2026-07-10' }, // tipo errado
        ]);

        const resultado = await service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.repasse.pendente).toBe(true);
    });

    it('mês sem despesa ALUGUEL paga: nunca lança erro, sai tudo zerado e marcado como pendente', async () => {
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000, 'EM_ABERTO')]);

        const resultado = await service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.repasse).toEqual({ valorBruto: 0, valorComissao: 0, valorLiquido: 0, pendente: true });
        expect(resultado.dataPagamento).toBeNull();
    });

    it('posse partilhada: cada locador vê só a própria fatia do repasse', async () => {
        imoveisService.buscarPorId.mockResolvedValue({
            ...imovel,
            propriedadeimovel: [
                { idLocador: '10', percentualParticipacao: 60 },
                { idLocador: '11', percentualParticipacao: 40 },
            ],
        });
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);

        const resultado = await service.montarRecibo(1, 11, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.repasse.valorBruto).toBe(400); // 1000 * 40%
    });

    it('gerarPdf delega a montagem do recibo e devolve o PDF com o nome do arquivo', async () => {
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);

        const resultado = await service.gerarPdf(1, 10, new Date('2026-07-01T00:00:00.000Z'), { locador: { nome: 'Maria da Silva' } });

        expect(resultado.nomeArquivo).toBe('Recibo de Aluguel 2026-07 - Maria da Silva.pdf');
        expect(Buffer.isBuffer(resultado.buffer)).toBe(true);
        expect(resultado.buffer.length).toBeGreaterThan(0);
        //Assinatura de um PDF válido: todo arquivo PDF começa com "%PDF-"
        expect(resultado.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    });

    describe('data de repasse (API de Repasses)', () => {
        beforeEach(() => {
            despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);
        });

        it('sem token de autorização, nem tenta consultar a API de repasses — dataRepasse fica null', async () => {
            const resultado = await service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z'));

            expect(httpService.get).not.toHaveBeenCalled();
            expect(resultado.dataRepasse).toBeNull();
        });

        it('encontra um repasse já registrado: usa a dataRepasse real', async () => {
            httpService.get.mockReturnValue(of({ data: { dataRepasse: '2026-07-12' } }));

            const resultado = await service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z'), 'Bearer token-de-teste');

            expect(httpService.get).toHaveBeenCalledWith(
                expect.stringContaining('/repasses/buscar'),
                expect.objectContaining({
                    headers: { Authorization: 'Bearer token-de-teste' },
                    params: { idLocador: 10, idImovel: 1, competencia: '2026-07-01' },
                }),
            );
            expect(resultado.dataRepasse).toBe('2026-07-12');
        });

        it('nenhum repasse registrado ainda (404): dataRepasse fica null, sem lançar erro', async () => {
            httpService.get.mockReturnValue(throwError(() => ({ response: { status: 404 } })));

            const resultado = await service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z'), 'Bearer token-de-teste');

            expect(resultado.dataRepasse).toBeNull();
        });

        it('API de repasses fora do ar: não trava a geração do recibo, dataRepasse fica null', async () => {
            httpService.get.mockReturnValue(throwError(() => new Error('ECONNREFUSED')));

            const resultado = await service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z'), 'Bearer token-de-teste');

            expect(resultado.dataRepasse).toBeNull();
        });

        it('mês pendente: nem consulta a API de repasses (não há o que buscar)', async () => {
            despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000, 'EM_ABERTO')]);

            const resultado = await service.montarRecibo(1, 10, new Date('2026-07-01T00:00:00.000Z'), 'Bearer token-de-teste');

            expect(httpService.get).not.toHaveBeenCalled();
            expect(resultado.dataRepasse).toBeNull();
        });
    });
});
