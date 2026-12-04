import { NotFoundException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { RecibosGrupoLocadorService } from './recibos-grupo-locador.service';

describe('RecibosGrupoLocadorService', () => {
    let service: RecibosGrupoLocadorService;
    let memoriaGrupoService: any;
    let despesasService: any;
    let httpService: any;

    const donos = [
        { idLocador: '10', percentualParticipacao: 50 },
        { idLocador: '20', percentualParticipacao: 50 },
    ];
    const imovel = (id: number, rua: string) => ({ id, endereco: { rua, numero: String(id), complemento: null }, propriedadeimovel: [] });

    //Contrato 10 (5%): lojas 1 e 2, aluguel único de R$ 5.000. Contrato 11 (10%): loja 3, R$ 2.000.
    const contrato10 = { id: BigInt(10), nome: 'Lojas A e B', idImovel: 1, idLocatario: BigInt(99), comissao: 0.05 };
    const contrato11 = { id: BigInt(11), nome: 'Loja C', idImovel: 3, idLocatario: BigInt(99), comissao: 0.1 };
    const competencia = new Date('2026-12-01T00:00:00.000Z');

    const aluguelPago = (valor: number) => ({ id: '1', tipo: 'ALUGUEL', status: 'PAGA', valor, competencia: new Date('2026-12-01'), dataVencimento: new Date('2026-12-10'), dataPagamento: new Date('2026-12-05') });

    beforeEach(() => {
        memoriaGrupoService = {
            carregarGrupo: jest.fn().mockResolvedValue({ id: 1, nome: 'Lojas Centro', imovel: [] }),
            separarContratosAtivos: jest.fn().mockResolvedValue({
                contratos: [
                    { contrato: contrato10, imoveis: [imovel(1, 'Rua A'), imovel(2, 'Rua B')] },
                    { contrato: contrato11, imoveis: [imovel(3, 'Rua C')] },
                ],
                imoveisSemContrato: [],
            }),
            proprietariosDoBloco: jest.fn().mockReturnValue(donos),
        };
        despesasService = {
            listarDespesas: jest.fn(async (idContrato: number) => [aluguelPago(idContrato === 10 ? 5000 : 2000)]),
        };
        httpService = { get: jest.fn().mockReturnValue(of({ data: { dataRepasse: '2026-12-08' } })) };

        service = new RecibosGrupoLocadorService(memoriaGrupoService, despesasService, httpService);
    });

    it('as despesas de cada contrato entram no bloco dele e no total, e o PDF sai', async () => {
        despesasService.listarDespesas.mockImplementation(async (idContrato: number) => [
            aluguelPago(idContrato === 10 ? 5000 : 2000),
            ...(idContrato === 11
                ? [{ id: '70', tipo: 'DESCONTO', descricao: 'Conserto', valor: 200, status: 'EM_ABERTO', idLocadorDestino: '10', competencia: new Date('2026-12-01'), dataVencimento: new Date('2026-12-10') }]
                : []),
        ]);

        const recibo = await service.montarRecibo(1, 10, competencia, 'Bearer x');

        expect(recibo.blocos[1].repasse).toMatchObject({ valorDespesas: 200, valorLiquido: 700 });
        expect(recibo.total).toMatchObject({ valorDespesas: 200, valorLiquido: 3075 });
        const { buffer } = await service.gerarPdf(1, 10, competencia, { locador: { nome: 'Maria' }, locatario: null, administradora: null });
        expect(buffer.length).toBeGreaterThan(1000);
    });

    it('soma os contratos do grupo, cada um com a comissão da sua própria porcentagem', async () => {
        const recibo = await service.montarRecibo(1, 10, competencia, 'Bearer x');

        // fatia de 50%: contrato 10 -> 2.500 (comissão 5% = 125, líquido 2.375); contrato 11 -> 1.000 (10% = 100, líquido 900)
        expect(recibo.blocos[0].repasse).toMatchObject({ valorBruto: 2500, valorComissao: 125, valorLiquido: 2375 });
        expect(recibo.blocos[1].repasse).toMatchObject({ valorBruto: 1000, valorComissao: 100, valorLiquido: 900 });
        expect(recibo.total).toEqual({ valorBruto: 3500, valorComissao: 225, valorDespesas: 0, valorLiquido: 3275 });
        expect(recibo.pendente).toBe(false);
    });

    it('o contrato compartilhado entra uma vez só, com as duas lojas', async () => {
        const recibo = await service.montarRecibo(1, 10, competencia);

        expect(recibo.blocos).toHaveLength(2);
        expect(recibo.blocos[0].imoveis.map((i) => i.idImovel)).toEqual([1, 2]);
    });

    it('contrato com aluguel ainda não pago aparece pendente e não soma nada; o total só considera os pagos', async () => {
        despesasService.listarDespesas.mockImplementation(async (idContrato: number) =>
            idContrato === 11 ? [{ ...aluguelPago(2000), status: 'EM_ABERTO', dataPagamento: null }] : [aluguelPago(5000)],
        );

        const recibo = await service.montarRecibo(1, 10, competencia);

        expect(recibo.blocos[1].repasse.pendente).toBe(true);
        expect(recibo.total.valorLiquido).toBe(2375);
        expect(recibo.pendente).toBe(false); // só é "pendente" quando NENHUM contrato foi pago
    });

    it('usa a data do repasse registrado (api-repasses); sem registro ou com a API fora, segue sem ela', async () => {
        const comRegistro = await service.montarRecibo(1, 10, competencia, 'Bearer x');
        expect(comRegistro.dataRepasse).toBe('2026-12-08');
        // procura o repasse DO GRUPO (um por locador e mês), não o de cada imóvel
        expect(httpService.get).toHaveBeenCalledWith(expect.stringContaining('/repasses/buscar'), expect.objectContaining({ params: { idLocador: 10, idGrupo: 1, competencia: '2026-12-01' } }));
        expect(comRegistro.idImovelAncora).toBe(1);

        httpService.get.mockReturnValue(throwError(() => new Error('fora do ar')));
        const semApi = await service.montarRecibo(1, 10, competencia, 'Bearer x');
        expect(semApi.dataRepasse).toBeNull();

        const semToken = await service.montarRecibo(1, 10, competencia);
        expect(semToken.dataRepasse).toBeNull();
    });

    it('ignora contrato de lojas que não são deste locador; 404 se não for dono de nada no grupo', async () => {
        memoriaGrupoService.proprietariosDoBloco.mockImplementation((imoveis: any[]) =>
            imoveis[0].id === 3 ? [{ idLocador: '77', percentualParticipacao: 100 }] : donos,
        );

        const recibo = await service.montarRecibo(1, 10, competencia);
        expect(recibo.blocos.map((b) => b.idContrato)).toEqual(['10']);

        await expect(service.montarRecibo(1, 555, competencia)).rejects.toThrow(NotFoundException);
    });

    it('gera o PDF do grupo com um nome de arquivo que identifica grupo, mês e locador', async () => {
        const { buffer, nomeArquivo } = await service.gerarPdf(
            1, 10, competencia,
            { locador: { nome: 'Maria', documento: '123' }, locatario: { nome: 'Inquilino' }, administradora: null },
        );

        expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
        expect(nomeArquivo).toBe('Recibo de Aluguel Lojas Centro 2026-12 - Maria.pdf');
    });
});
