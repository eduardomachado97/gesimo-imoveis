import { NotFoundException } from '@nestjs/common';
import { RecibosLocatarioService } from './recibos-locatario.service';
import * as geradorPdf from '../pdf/gerar-pdf';

describe('RecibosLocatarioService', () => {
    let service: RecibosLocatarioService;
    let imoveisService: any;
    let contratosService: any;
    let despesasService: any;

    const imovel = {
        id: 1,
        endereco: { rua: 'Rua Buenos Aires', numero: '113' },
        propriedadeimovel: [{ idLocador: '10', percentualParticipacao: 100 }],
    };

    const contratoAtivo = {
        id: '5',
        status: 'ATIVO',
        comissao: 0.05,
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

        service = new RecibosLocatarioService(imoveisService, contratosService, despesasService);
    });

    it('rejeita quando o imóvel não tem contrato ATIVO', async () => {
        contratosService.listarTodos.mockResolvedValue([{ ...contratoAtivo, status: 'ENCERRADO' }]);

        await expect(
            service.montarRecibo(1, 20, new Date('2026-07-01T00:00:00.000Z')),
        ).rejects.toThrow('contrato de locação ATIVO');
    });

    it('rejeita quando o locatário informado não é o locatário atual do imóvel', async () => {
        await expect(
            service.montarRecibo(1, 999, new Date('2026-07-01T00:00:00.000Z')),
        ).rejects.toThrow(NotFoundException);
    });

    it('calcula a quitação a partir da despesa ALUGUEL/PAGA do mês certo, com o valor CHEIO (sem rateio)', async () => {
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);

        const resultado = await service.montarRecibo(1, 20, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.quitacao).toEqual({ valorPago: 1000, pendente: false });
        expect(resultado.dataPagamento).toBe('2026-07-10');
    });

    it('casa pela COMPETÊNCIA, não pelo mês de vencimento, quando a despesa tem os dois divergentes (vencimento no mês seguinte, prática real da imobiliária)', async () => {
        // Aluguel usado em junho, vencimento em julho — mesmo caso do achado real que motivou este campo.
        despesasService.listarDespesas.mockResolvedValue([
            despesaAluguel('2026-07-10', 1000, 'PAGA', '2026-07-10', '2026-06-01'),
        ]);

        const resultado = await service.montarRecibo(1, 20, new Date('2026-06-01T00:00:00.000Z'));

        expect(resultado.quitacao).toEqual({ valorPago: 1000, pendente: false });
    });

    it('ignora despesas de OUTRO mês ou de outro tipo', async () => {
        despesasService.listarDespesas.mockResolvedValue([
            despesaAluguel('2026-06-10', 500), // mês errado
            { tipo: 'CONDOMINIO', status: 'PAGA', valor: 300, dataVencimento: '2026-07-10', dataPagamento: '2026-07-10' }, // tipo errado
        ]);

        const resultado = await service.montarRecibo(1, 20, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.quitacao.pendente).toBe(true);
    });

    it('mês sem despesa ALUGUEL paga: nunca lança erro, sai tudo zerado e marcado como pendente', async () => {
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000, 'EM_ABERTO')]);

        const resultado = await service.montarRecibo(1, 20, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.quitacao).toEqual({ valorPago: 0, pendente: true });
        expect(resultado.dataPagamento).toBeNull();
    });

    it('posse partilhada: o locatário deve o valor CHEIO, não uma fatia rateada', async () => {
        imoveisService.buscarPorId.mockResolvedValue({
            ...imovel,
            propriedadeimovel: [
                { idLocador: '10', percentualParticipacao: 60 },
                { idLocador: '11', percentualParticipacao: 40 },
            ],
        });
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);

        const resultado = await service.montarRecibo(1, 20, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.quitacao.valorPago).toBe(1000);
    });

    it('monta o recibo trazendo os proprietários reais do imóvel (idLocador + percentual, vindos do banco)', async () => {
        imoveisService.buscarPorId.mockResolvedValue({
            ...imovel,
            propriedadeimovel: [
                { idLocador: '10', percentualParticipacao: 60 },
                { idLocador: '11', percentualParticipacao: 40 },
            ],
        });
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);

        const resultado = await service.montarRecibo(1, 20, new Date('2026-07-01T00:00:00.000Z'));

        expect(resultado.proprietarios).toEqual([
            { idLocador: 10, percentualParticipacao: 60 },
            { idLocador: 11, percentualParticipacao: 40 },
        ]);
    });

    it('gerarPdf casa cada proprietário com o nome/documento resolvido pelo front, por idLocador', async () => {
        imoveisService.buscarPorId.mockResolvedValue({
            ...imovel,
            propriedadeimovel: [
                { idLocador: '10', percentualParticipacao: 60 },
                { idLocador: '11', percentualParticipacao: 40 },
            ],
        });
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);
        const espiao = jest.spyOn(geradorPdf, 'gerarPdfReciboAluguelLocatario').mockResolvedValue(Buffer.from('%PDF-fake'));

        await service.gerarPdf(1, 20, new Date('2026-07-01T00:00:00.000Z'), {
            locatario: { nome: 'João Pereira' },
            locadores: [{ idLocador: 10, nome: 'Maria da Silva', documento: '123.456.789-00' }],
        });

        expect(espiao).toHaveBeenCalledWith(
            expect.objectContaining({
                locadores: [
                    { nome: 'Maria da Silva', documento: '123.456.789-00', percentualParticipacao: 60 },
                    { nome: 'Locador #11', documento: null, percentualParticipacao: 40 }, // sem exibição do front: aparece por ID, nunca é omitido
                ],
            }),
        );

        espiao.mockRestore();
    });

    it('gerarPdf delega a montagem do recibo e devolve o PDF com o nome do arquivo', async () => {
        despesasService.listarDespesas.mockResolvedValue([despesaAluguel('2026-07-10', 1000)]);

        const resultado = await service.gerarPdf(1, 20, new Date('2026-07-01T00:00:00.000Z'), { locatario: { nome: 'João Pereira' } });

        expect(resultado.nomeArquivo).toBe('Recibo de Aluguel 2026-07 - João Pereira.pdf');
        expect(Buffer.isBuffer(resultado.buffer)).toBe(true);
        expect(resultado.buffer.length).toBeGreaterThan(0);
        //Assinatura de um PDF válido: todo arquivo PDF começa com "%PDF-"
        expect(resultado.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    });
});
