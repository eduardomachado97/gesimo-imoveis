import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MemoriaCalculoService } from './memoria-calculo.service';

//Simula uma linha já persistida (o que Prisma devolveria de verdade), para os testes de idempotência/regerar
function memoriaPersistidaFake() {
    return {
        id: 9,
        idContrato: BigInt(5),
        idImovel: 1,
        competencia: new Date(Date.UTC(2026, 6, 1)),
        valorAluguelBase: 10000,
        totalAPagar: 10000,
        geradoPorUsuarioId: 1,
        criadoEm: new Date(),
        itens: [],
    };
}

describe('MemoriaCalculoService', () => {
    let service: MemoriaCalculoService;
    let prisma: any;
    let imoveisService: any;
    let contratosService: any;
    let despesasService: any;
    let irrfService: any;

    const imovel = {
        id: 1,
        endereco: { rua: 'Rua Buenos Aires', numero: '113', bairro: 'Centro' },
        status: 'ALUGADO',
        propriedadeimovel: [
            { idLocador: '10', percentualParticipacao: 60 },
            { idLocador: '20', percentualParticipacao: 40 },
        ],
    };

    const contratoAtivo = {
        id: '5',
        status: 'ATIVO',
        valorAluguel: 10000,
        idLocatario: '99',
        dataReajuste: '2026-07-01',
    };

    const dtoBase: any = {
        idImovel: 1,
        competencia: new Date('2026-07-15'), // dia qualquer do mês; o service normaliza pro dia 1
        proprietarios: [
            { idLocador: 10, nome: 'Maria' },
            { idLocador: 20, nome: 'José' },
        ],
    };

    beforeEach(() => {
        prisma = {
            memoriacalculo: {
                findUnique: jest.fn().mockResolvedValue(null),
                findMany: jest.fn().mockResolvedValue([]),
                create: jest.fn().mockImplementation(({ data }: any) => ({
                    id: 1,
                    ...data,
                    itens: data.itens.create,
                })),
                delete: jest.fn(),
            },
            $transaction: jest.fn().mockImplementation((fn: any) => fn(prisma)),
        };
        imoveisService = { buscarPorId: jest.fn().mockResolvedValue(imovel) };
        contratosService = { listarTodos: jest.fn().mockResolvedValue([contratoAtivo]) };
        despesasService = {
            buscarPorId: jest.fn(),
            criarAvulsa: jest.fn(),
            listarPorImovel: jest.fn().mockResolvedValue([]),
            listarDespesas: jest.fn().mockResolvedValue([]),
        };
        irrfService = { calcular: jest.fn().mockResolvedValue({ valorIrrf: 0 }) };

        service = new MemoriaCalculoService(prisma, imoveisService, contratosService, despesasService, irrfService);
    });

    it('rejeita quando o imóvel não tem contrato ATIVO', async () => {
        contratosService.listarTodos.mockResolvedValue([{ ...contratoAtivo, status: 'ENCERRADO' }]);

        await expect(service.gerar(dtoBase, 1)).rejects.toThrow(BadRequestException);
    });

    it('rejeita quando falta o nome de um proprietário do imóvel', async () => {
        await expect(
            service.gerar({ ...dtoBase, proprietarios: [{ idLocador: 10, nome: 'Maria' }] }, 1),
        ).rejects.toThrow('proprietário 20');
    });

    it('rateia o aluguel, calcula o IRRF por proprietário e persiste (sem descontar o IRRF do valor cobrado do locatário)', async () => {
        irrfService.calcular.mockResolvedValueOnce({ valorIrrf: 100 }).mockResolvedValueOnce({ valorIrrf: 0 });

        const resultado = await service.gerar(dtoBase, 42);

        expect(irrfService.calcular).toHaveBeenNthCalledWith(1, {
            tipoPessoa: 'FISICA',
            baseCalculo: 6000, // 60% de 10000
            dataCompetencia: new Date(Date.UTC(2026, 6, 1)),
            numeroDependentes: 0,
        });
        // Este documento é o aviso de cobrança ao locatário: valorAPagar é o valor BRUTO (o IRRF de 100
        // fica só registrado em valorIrrf, para o futuro repasse — não reduz o que é cobrado do locatário).
        expect(resultado.itens[0]).toMatchObject({ idLocador: '10', valorAluguel: 6000, valorIrrf: 100, valorAPagar: 6000 });
        expect(resultado.itens[1]).toMatchObject({ idLocador: '20', valorAluguel: 4000, valorIrrf: 0, valorAPagar: 4000 });
        expect(resultado.totalAPagar).toBe(10000);
        expect(resultado.geradoPorUsuarioId).toBe(42);
    });

    describe('locatário Pessoa Jurídica: retém o IRRF e deposita o total já abatido', () => {
        it('abate o IRRF de todos os locadores do total a depositar e da parte de cada um', async () => {
            irrfService.calcular.mockResolvedValueOnce({ valorIrrf: 100 }).mockResolvedValueOnce({ valorIrrf: 20 });

            const resultado = await service.gerar({ ...dtoBase, locatarioPessoaJuridica: true }, 42);

            expect(resultado.locatarioPessoaJuridica).toBe(true);
            expect(resultado.valorIrrfRetido).toBe(120);
            expect(resultado.totalAPagar).toBe(9880); // 10.000 − 120
            expect(resultado.totalAntesDoIrrf).toBe(10000);
            // O IRRF continua registrado em cada item e a parte de cada locador já vem sem ele
            expect(resultado.itens[0]).toMatchObject({ valorIrrf: 100, valorAPagar: 5900 });
            expect(resultado.itens[1]).toMatchObject({ valorIrrf: 20, valorAPagar: 3980 });
        });

        it('locatário Pessoa Física (ou sem a marca) mantém o total cheio: o IRRF segue só informativo', async () => {
            irrfService.calcular.mockResolvedValue({ valorIrrf: 100 });

            const resultado = await service.gerar(dtoBase, 42);

            expect(resultado.locatarioPessoaJuridica).toBe(false);
            expect(resultado.valorIrrfRetido).toBe(0);
            expect(resultado.totalAPagar).toBe(10000);
        });

        it('recusa (400) quando falta a tabela de IR: o depósito sairia errado e nada é gravado', async () => {
            irrfService.calcular.mockRejectedValue(new NotFoundException('sem tabela'));

            await expect(service.gerar({ ...dtoBase, locatarioPessoaJuridica: true }, 42)).rejects.toThrow('não há tabela de IR');
            expect(prisma.memoriacalculo.create).not.toHaveBeenCalled();
        });
    });

    it('não bloqueia a geração quando não há tabela de IR vigente: valorIrrf fica null (≠ 0) e tabelaIrAusente vira true', async () => {
        irrfService.calcular.mockRejectedValue(new NotFoundException('sem tabela'));

        const resultado = await service.gerar(dtoBase, 42);

        expect(resultado.itens[0].valorIrrf).toBeNull();
        expect(resultado.itens[1].valorIrrf).toBeNull();
        expect(resultado.tabelaIrAusente).toBe(true);
        // O valor cobrado do locatário não é afetado pela ausência de tabela de IR
        expect(resultado.itens[0].valorAPagar).toBe(6000);
        expect(resultado.totalAPagar).toBe(10000);
    });

    it('propaga qualquer erro de cálculo de IR que não seja "tabela ausente"', async () => {
        irrfService.calcular.mockRejectedValue(new BadRequestException('rendimento inválido'));

        await expect(service.gerar(dtoBase, 42)).rejects.toThrow(BadRequestException);
    });

    it('devolve a memória já existente sem recalcular quando regerar não é true', async () => {
        const existente = memoriaPersistidaFake();
        prisma.memoriacalculo.findUnique.mockResolvedValue(existente);

        const resultado = await service.gerar(dtoBase, 1);

        expect(resultado.id).toBe(9);
        expect(irrfService.calcular).not.toHaveBeenCalled();
        expect(prisma.memoriacalculo.create).not.toHaveBeenCalled();
    });

    it('regerar=true substitui a memória existente (apaga e cria de novo)', async () => {
        const existente = memoriaPersistidaFake();
        prisma.memoriacalculo.findUnique.mockResolvedValue(existente);

        await service.gerar({ ...dtoBase, regerar: true }, 1);

        expect(prisma.memoriacalculo.delete).toHaveBeenCalledWith({ where: { id: 9 } });
        expect(prisma.memoriacalculo.create).toHaveBeenCalled();
    });

    it('despesa extra NOVA é criada como despesa de verdade e rateada proporcionalmente', async () => {
        despesasService.criarAvulsa.mockResolvedValue({
            id: '77', idContratoLocacao: '5', tipo: 'SEGURO_INCENDIO', descricao: 'Seguro', valor: 500,
        });

        const resultado = await service.gerar(
            { ...dtoBase, despesasExtras: [{ origem: 'NOVA', tipo: 'SEGURO_INCENDIO', descricao: 'Seguro', valor: 500, dataVencimento: new Date() }] },
            1,
        );

        expect(despesasService.criarAvulsa).toHaveBeenCalledWith(
            expect.objectContaining({ idContratoLocacao: 5, tipo: 'SEGURO_INCENDIO', valor: 500 }),
        );
        expect(resultado.itens[0].valorReembolsos).toBe(300); // 60% de 500
        expect(resultado.itens[1].valorReembolsos).toBe(200);
    });

    it('despesa extra EXISTENTE precisa pertencer a um contrato deste imóvel', async () => {
        despesasService.buscarPorId.mockResolvedValue({ id: '1', idContratoLocacao: '999', tipo: 'IPTU', descricao: 'IPTU', valor: 100 });

        await expect(
            service.gerar({ ...dtoBase, despesasExtras: [{ origem: 'EXISTENTE', idDespesa: 1 }] }, 1),
        ).rejects.toThrow('não pertence a este imóvel');
    });

    it('despesa de ALUGUEL do mesmo mês da memória não é somada de novo (o aluguel já é a base)', async () => {
        despesasService.buscarPorId.mockImplementation(async (id: number) =>
            id === 1
                ? { id: '1', idContratoLocacao: '5', tipo: 'ALUGUEL', descricao: 'Aluguel referente ao mês 7/2026', valor: 10000, competencia: new Date('2026-07-01'), dataVencimento: new Date('2026-08-10') }
                : { id: '2', idContratoLocacao: '5', tipo: 'CONDOMINIO', descricao: 'Condomínio', valor: 1720, competencia: new Date('2026-07-01'), dataVencimento: new Date('2026-08-10') },
        );

        despesasService.listarDespesas.mockResolvedValue([
            { id: '1', idContratoLocacao: '5', tipo: 'ALUGUEL', descricao: 'Aluguel referente ao mês 7/2026', valor: 10000, competencia: new Date('2026-07-01'), dataVencimento: new Date('2026-08-10') },
        ]);

        const resultado = await service.gerar(
            { ...dtoBase, despesasExtras: [{ origem: 'EXISTENTE', idDespesa: 1 }, { origem: 'EXISTENTE', idDespesa: 2 }] },
            1,
        );

        // aluguel 10.000 uma vez só + condomínio 1.720 — nunca 21.720
        expect(resultado.totalAPagar).toBe(11720);
        expect(resultado.itens[0].detalhesExtras).toHaveLength(1);
        expect(resultado.itens[0].detalhesExtras[0]).toMatchObject({ descricao: 'Condomínio', valor: 1032 }); // 60% de 1.720
    });

    describe('aluguel do mês vindo da despesa lançada', () => {
        const despesaDeAluguel = (valor: number, extra: any = {}) => ({
            id: '10', idContratoLocacao: '5', tipo: 'ALUGUEL', descricao: 'ALUGUEL JULHO', valor,
            competencia: new Date('2026-07-01'), dataVencimento: new Date('2026-07-10'), ...extra,
        });

        it('usa o valor e o nome da despesa de aluguel, e não o valor do contrato', async () => {
            despesasService.listarDespesas.mockResolvedValue([despesaDeAluguel(10500)]);

            const resultado = await service.gerar(dtoBase, 1);

            expect(resultado.valorAluguelBase).toBe(10500); // contrato diz 10000
            expect(resultado.descricaoAluguel).toBe('ALUGUEL JULHO');
            expect(resultado.totalAPagar).toBe(10500);
            expect(resultado.itens[0].valorAluguel).toBe(6300); // 60% de 10500
        });

        it('sem despesa de aluguel do mês, cai no valor do contrato e não grava nome', async () => {
            despesasService.listarDespesas.mockResolvedValue([despesaDeAluguel(10500, { competencia: new Date('2026-06-01') })]);

            const resultado = await service.gerar(dtoBase, 1);

            expect(resultado.valorAluguelBase).toBe(10000);
            expect(resultado.descricaoAluguel).toBeNull();
        });

        it('reajuste aplicado nesta geração: vale o valor novo do contrato, com o nome da despesa', async () => {
            despesasService.listarDespesas.mockResolvedValue([despesaDeAluguel(9690)]); // lançada antes do reajuste

            const resultado = await service.gerar(
                { ...dtoBase, reajuste: { indice: 'IGPM', percentual: 3.18, valorAnterior: 9690 } },
                1,
            );

            expect(resultado.valorAluguelBase).toBe(10000);
            expect(resultado.descricaoAluguel).toBe('ALUGUEL JULHO');
        });

        it('mais de um aluguel no mês: usa o lançado por último', async () => {
            despesasService.listarDespesas.mockResolvedValue([
                despesaDeAluguel(9000, { id: '10' }),
                despesaDeAluguel(10800, { id: '11', descricao: 'ALUGUEL JULHO CORRIGIDO' }),
            ]);

            const resultado = await service.gerar(dtoBase, 1);

            expect(resultado.valorAluguelBase).toBe(10800);
            expect(resultado.descricaoAluguel).toBe('ALUGUEL JULHO CORRIGIDO');
        });
    });

    it('despesa do tipo DESCONTO lançada na aba Despesas vira abatimento (reduz o depósito e a base do IRRF); ACRÉSCIMO soma como despesa extra', async () => {
        despesasService.buscarPorId.mockImplementation(async (id: number) =>
            id === 70
                ? { id: '70', idContratoLocacao: '5', tipo: 'DESCONTO', descricao: 'Abono', valor: 500, competencia: new Date('2026-07-01'), dataVencimento: new Date('2026-07-10') }
                : { id: '71', idContratoLocacao: '5', tipo: 'ACRESCIMO', descricao: 'Fundo de Reserva', valor: 200, competencia: new Date('2026-07-01'), dataVencimento: new Date('2026-07-10') },
        );

        const resultado = await service.gerar(
            { ...dtoBase, despesasExtras: [{ origem: 'EXISTENTE', idDespesa: 70 }, { origem: 'EXISTENTE', idDespesa: 71 }] },
            1,
        );

        expect(resultado.totalAPagar).toBe(9700); // 10.000 − 500 (desconto) + 200 (acréscimo)
        expect(irrfService.calcular).toHaveBeenNthCalledWith(1, expect.objectContaining({ baseCalculo: 5700 })); // 60% de (10.000 − 500)
    });

    it('despesa categorizada aparece como "<DESCRIÇÃO> — <Tipo>"; tipo OUTRA fica só com a descrição', async () => {
        despesasService.buscarPorId.mockImplementation(async (id: number) =>
            id === 1
                ? { id: '1', idContratoLocacao: '5', tipo: 'SEGURO_INCENDIO', descricao: 'PARCELA 2/4', valor: 100, competencia: null, dataVencimento: new Date('2026-07-10') }
                : { id: '2', idContratoLocacao: '5', tipo: 'OUTRA', descricao: 'REPARO DO PORTÃO', valor: 50, competencia: null, dataVencimento: new Date('2026-07-10') },
        );

        const resultado = await service.gerar(
            { ...dtoBase, despesasExtras: [{ origem: 'EXISTENTE', idDespesa: 1 }, { origem: 'EXISTENTE', idDespesa: 2 }] },
            1,
        );

        const descricoes = resultado.itens[0].detalhesExtras.map((extra: any) => extra.descricao);
        expect(descricoes).toEqual(['PARCELA 2/4 — Seguro Incêndio', 'REPARO DO PORTÃO']);
    });

    it('aluguel de OUTRO mês (em atraso) continua valendo como despesa extra', async () => {
        despesasService.buscarPorId.mockResolvedValue({
            id: '3', idContratoLocacao: '5', tipo: 'ALUGUEL', descricao: 'Aluguel referente ao mês 6/2026', valor: 10000,
            competencia: new Date('2026-06-01'), dataVencimento: new Date('2026-07-10'),
        });

        const resultado = await service.gerar({ ...dtoBase, despesasExtras: [{ origem: 'EXISTENTE', idDespesa: 3 }] }, 1);

        expect(resultado.totalAPagar).toBe(20000);
    });

    it('não aceita lançar uma despesa NOVA do tipo ALUGUEL (o aluguel do mês já é incluído)', async () => {
        await expect(
            service.gerar(
                { ...dtoBase, despesasExtras: [{ origem: 'NOVA', tipo: 'ALUGUEL', descricao: 'Aluguel', valor: 10000, dataVencimento: new Date() }] },
                1,
            ),
        ).rejects.toThrow('já é incluído automaticamente');
        expect(despesasService.criarAvulsa).not.toHaveBeenCalled();
    });

    it('o total do depósito é integral e independe do rateio entre os proprietários', async () => {
        despesasService.buscarPorId.mockResolvedValue({ id: '2', idContratoLocacao: '5', tipo: 'IPTU', descricao: '7/10 IPTU', valor: 2857.8, competencia: null, dataVencimento: new Date('2026-07-10') });

        const resultado = await service.gerar({ ...dtoBase, despesasExtras: [{ origem: 'EXISTENTE', idDespesa: 2 }] }, 1);

        expect(resultado.totalAPagar).toBe(12857.8);
        // cada locador vê só a sua parte, apenas demonstrativa
        expect(resultado.itens[0].valorReembolsos).toBe(1714.68); // 60%
        expect(resultado.itens[1].valorReembolsos).toBe(1143.12); // 40%
    });

    it('abatimento reduz o total do depósito e é rateado (reduzindo a base do IRRF de cada proprietário)', async () => {
        const resultado = await service.gerar(
            { ...dtoBase, ajustesManuais: [{ tipo: 'DESCONTO', descricao: 'Abatimento por reparo', valor: 1000 }] },
            1,
        );

        expect(resultado.totalAPagar).toBe(9000);
        expect(irrfService.calcular).toHaveBeenNthCalledWith(1, expect.objectContaining({ baseCalculo: 5400 })); // 6000 - 60% de 1000
        expect(irrfService.calcular).toHaveBeenNthCalledWith(2, expect.objectContaining({ baseCalculo: 3600 })); // 4000 - 40% de 1000
    });

    it('grava o retrato da conta bancária e do reajuste no registro', async () => {
        const resultado = await service.gerar(
            {
                ...dtoBase,
                contaBancaria: { banco: 'SANTANDER', agencia: '3458', numero: '13.003.981-9', titular: 'Estilo Adm.' },
                reajuste: { indice: 'IGPM', percentual: 3.18, valorAnterior: 9690 },
            },
            1,
        );

        expect(resultado.contaBancaria).toMatchObject({ banco: 'SANTANDER', agencia: '3458' });
        expect(resultado.reajuste).toMatchObject({ indice: 'IGPM', percentual: 3.18, valorAnterior: 9690 });
    });

    it('montarPreparacao junta imóvel, contrato ativo, despesas em aberto e memória existente', async () => {
        despesasService.listarPorImovel.mockResolvedValue([{ id: '1', descricao: 'IPTU' }]);

        const resultado = await service.montarPreparacao(1, new Date('2026-07-01'));

        expect(resultado.proprietarios).toHaveLength(2);
        expect(resultado.contratoAtivo).toMatchObject({ id: '5', valorAluguel: 10000 });
        expect(resultado.despesasEmAberto).toHaveLength(1);
        expect(despesasService.listarPorImovel).toHaveBeenCalledWith(1, true);
    });

    it('montarPreparacao devolve contratoAtivo null quando não há contrato ativo', async () => {
        contratosService.listarTodos.mockResolvedValue([]);

        const resultado = await service.montarPreparacao(1, new Date('2026-07-01'));

        expect(resultado.contratoAtivo).toBeNull();
    });

    describe('listarTodas', () => {
        const memoriaComImovel = {
            ...memoriaPersistidaFake(),
            imovel: { endereco: { rua: 'Rua Buenos Aires', numero: '113', bairro: 'Centro' } },
        };

        it('resolve o endereço do imóvel em cada memória (a tabela só guarda o idImovel)', async () => {
            prisma.memoriacalculo.findMany.mockResolvedValue([memoriaComImovel]);

            const resultado = await service.listarTodas();

            expect(resultado[0].imovelEndereco).toBe('Rua Buenos Aires, 113 — Centro');
        });

        it('sem filtros, não restringe a busca', async () => {
            await service.listarTodas();

            expect(prisma.memoriacalculo.findMany).toHaveBeenCalledWith(
                expect.objectContaining({ where: {} }),
            );
        });

        it('filtra por idImovel e por competência (normalizada para o 1º dia do mês)', async () => {
            await service.listarTodas({ idImovel: 7, competencia: new Date('2026-07-15') });

            expect(prisma.memoriacalculo.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { idImovel: 7, competencia: new Date(Date.UTC(2026, 6, 1)) },
                }),
            );
        });

        it('ordena da competência mais recente para a mais antiga', async () => {
            await service.listarTodas();

            expect(prisma.memoriacalculo.findMany).toHaveBeenCalledWith(
                expect.objectContaining({ orderBy: [{ competencia: 'desc' }, { criadoEm: 'desc' }] }),
            );
        });
    });
});

describe('MemoriaCalculoService - contrato compartilhado', () => {
    it('recusa a memória por imóvel quando o contrato cobre mais de um imóvel (use a do grupo)', async () => {
        const prisma: any = { memoriacalculo: { findUnique: jest.fn() } };
        const imoveisService: any = { buscarPorId: jest.fn().mockResolvedValue({ id: 1 }) };
        const contratosService: any = {
            listarTodos: jest.fn().mockResolvedValue([{ id: '5', status: 'ATIVO', valorAluguel: 5000, imoveisAdicionais: [2] }]),
        };
        const service = new MemoriaCalculoService(prisma, imoveisService, contratosService, {} as any, {} as any);

        await expect(
            service.gerar({ idImovel: 1, competencia: new Date('2026-07-15'), proprietarios: [] } as any, 1),
        ).rejects.toThrow('memória de cálculo do grupo');
        expect(prisma.memoriacalculo.findUnique).not.toHaveBeenCalled();
    });
});
