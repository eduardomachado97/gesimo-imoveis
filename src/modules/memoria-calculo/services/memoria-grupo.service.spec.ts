import { BadRequestException, NotFoundException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { MemoriaGrupoService } from './memoria-grupo.service';

describe('MemoriaGrupoService', () => {
    let service: MemoriaGrupoService;
    let prisma: any;
    let contratosService: any;
    let despesasService: any;
    let irrfService: any;

    const donos = [
        { idLocador: BigInt(10), percentualParticipacao: 50 },
        { idLocador: BigInt(20), percentualParticipacao: 50 },
    ];
    const imovel = (id: number, rua: string, propriedadeimovel = donos) => ({
        id, status: 'ALUGADO', endereco: { rua, numero: String(id), complemento: null, bairro: 'Centro' }, propriedadeimovel,
    });

    //Lojas 1 e 2 dividem o contrato 10 (R$ 5.000); a loja 3 tem o contrato 11 (R$ 2.000); a loja 4 está sem contrato
    const grupo = { id: 1, nome: 'Lojas Centro', imovel: [imovel(1, 'Rua A'), imovel(2, 'Rua B'), imovel(3, 'Rua C'), imovel(4, 'Rua D')] };
    const contrato10 = { id: BigInt(10), nome: 'Contrato Lojas A e B', idImovel: 1, idLocatario: BigInt(99), valorAluguel: 5000, dataReajuste: null, contratoimoveladicional: [{ idImovel: 2 }] };
    const contrato11 = { id: BigInt(11), nome: 'Contrato Loja C', idImovel: 3, idLocatario: BigInt(99), valorAluguel: 2000, dataReajuste: null, contratoimoveladicional: [] };

    const dtoBase: any = {
        idGrupo: 1,
        competencia: new Date('2026-12-15'),
        proprietarios: [{ idLocador: 10, nome: 'Maria' }, { idLocador: 20, nome: 'João' }],
    };

    const despesaDoBanco = (sobrescrever: any) => ({
        id: '50', idContratoLocacao: '10', tipo: 'CONDOMINIO', descricao: 'NOVEMBRO', valor: 300, idImovel: 2,
        competencia: new Date('2026-12-01'), dataVencimento: new Date('2026-12-10'), ...sobrescrever,
    });

    beforeEach(() => {
        prisma = {
            grupoimovel: { findUnique: jest.fn().mockResolvedValue(grupo) },
            memoriagrupo: {
                findUnique: jest.fn().mockResolvedValue(null),
                create: jest.fn().mockImplementation(({ data }: any) => ({ id: 1, criadoEm: new Date(), ...data, itens: data.itens.create })),
                delete: jest.fn(),
            },
            $transaction: jest.fn().mockImplementation((funcao: any) => funcao(prisma)),
        };
        contratosService = {
            buscarContratoAtivoDoImovel: jest.fn(async (id: number) => ({ 1: contrato10, 2: contrato10, 3: contrato11 } as any)[id] ?? null),
        };
        despesasService = {
            listarDespesas: jest.fn().mockResolvedValue([]),
            listarPorImovel: jest.fn().mockResolvedValue([]),
            buscarPorId: jest.fn(),
            criarAvulsa: jest.fn(),
        };
        irrfService = { calcular: jest.fn().mockResolvedValue({ valorIrrf: 0 }) };

        service = new MemoriaGrupoService(prisma, contratosService, despesasService, irrfService);
    });

    it('um bloco por contrato; o contrato compartilhado entra uma vez, e a loja sem contrato fica de fora do documento', async () => {
        const memoria = await service.gerar(dtoBase, 1);

        expect(memoria.detalhamento.blocos.map((b) => b.idContrato)).toEqual(['10', '11']);
        expect(memoria.detalhamento.blocos[0]).toMatchObject({ compartilhado: true });
        expect(memoria.detalhamento.blocos[0].imoveis.map((i) => i.idImovel)).toEqual([1, 2]);
        expect(JSON.stringify(memoria.detalhamento)).not.toContain('Rua D'); // a loja 4 não aparece
        expect(memoria.totalAPagar).toBe(7000); // 5.000 (único) + 2.000
    });

    it('o aluguel de cada contrato vem da despesa de ALUGUEL do mês, não do contrato', async () => {
        despesasService.listarDespesas.mockImplementation(async (idContrato: number) =>
            idContrato === 10
                ? [despesaDoBanco({ id: '7', tipo: 'ALUGUEL', descricao: 'ALUGUEL DEZEMBRO', valor: 5300, idImovel: null })]
                : [],
        );

        const memoria = await service.gerar(dtoBase, 1);

        expect(memoria.detalhamento.blocos[0].aluguel).toEqual({ descricao: 'ALUGUEL DEZEMBRO', valor: 5300 });
        expect(memoria.totalAPagar).toBe(7300);
    });

    it('despesa de uma loja entra no bloco do contrato dela, com o tipo, e o aluguel do mês não é somado de novo', async () => {
        despesasService.listarDespesas.mockResolvedValue([despesaDoBanco({ id: '7', tipo: 'ALUGUEL', descricao: 'ALUGUEL DEZEMBRO', valor: 5000, idImovel: null })]);
        despesasService.buscarPorId.mockImplementation(async (id: number) =>
            id === 7 ? despesaDoBanco({ id: '7', tipo: 'ALUGUEL', descricao: 'ALUGUEL DEZEMBRO', valor: 5000, idImovel: null }) : despesaDoBanco({}),
        );

        const memoria = await service.gerar(
            { ...dtoBase, despesasExtras: [{ origem: 'EXISTENTE', idDespesa: 7 }, { origem: 'EXISTENTE', idDespesa: 50 }] },
            1,
        );

        const bloco = memoria.detalhamento.blocos[0];
        expect(bloco.despesas).toHaveLength(1);
        expect(bloco.despesas[0]).toMatchObject({ descricao: 'NOVEMBRO — Condomínio', valor: 300, idImovel: 2, endereco: expect.stringContaining('Rua B') });
        expect(bloco.subtotal).toBe(5300);
    });

    it('o IRRF de cada locador é calculado sobre a SOMA do aluguel de todos os contratos', async () => {
        await service.gerar(dtoBase, 1);

        // cada dono de 50%: 2.500 (contrato compartilhado) + 1.000 (loja C) = 3.500
        expect(irrfService.calcular).toHaveBeenCalledWith(expect.objectContaining({ baseCalculo: 3500 }));
        expect(irrfService.calcular).toHaveBeenCalledTimes(2);
    });

    it('abatimento de uma loja entra no contrato que a cobre; o do grupo todo aparece à parte', async () => {
        const memoria = await service.gerar(
            {
                ...dtoBase,
                ajustesManuais: [
                    { tipo: 'DESCONTO', descricao: 'ABATIMENTO LOJA C', valor: 200, idImovel: 3 },
                    { tipo: 'DESCONTO', descricao: 'ABATIMENTO DO GRUPO', valor: 100 },
                ],
            },
            1,
        );

        expect(memoria.detalhamento.blocos[1].ajustes).toHaveLength(1);
        expect(memoria.detalhamento.ajustesDoGrupo).toHaveLength(1);
        expect(memoria.totalAPagar).toBe(6700); // 7.000 - 200 - 100
    });

    it('reajuste aplicado a um contrato nesta geração faz valer o valor novo do contrato', async () => {
        despesasService.listarDespesas.mockImplementation(async (idContrato: number) =>
            idContrato === 11 ? [despesaDoBanco({ id: '8', idContratoLocacao: '11', tipo: 'ALUGUEL', descricao: 'ALUGUEL DEZEMBRO', valor: 1900, idImovel: null })] : [],
        );

        const memoria = await service.gerar(
            { ...dtoBase, reajustes: [{ idContrato: 11, indice: 'IGPM', percentual: 5.26, valorAnterior: 1900 }] },
            1,
        );

        expect(memoria.detalhamento.blocos[1].aluguel.valor).toBe(2000);
        expect(memoria.detalhamento.reajustes).toHaveLength(1);
    });

    describe('locatário Pessoa Jurídica: retém o IRRF e deposita o total já abatido', () => {
        it('abate do depósito único o IRRF de todos os locadores (calculado sobre a soma das lojas)', async () => {
            irrfService.calcular.mockResolvedValueOnce({ valorIrrf: 150 }).mockResolvedValueOnce({ valorIrrf: 50 });

            const memoria = await service.gerar({ ...dtoBase, locatarioPessoaJuridica: true }, 1);

            expect(memoria.locatarioPessoaJuridica).toBe(true);
            expect(memoria.valorIrrfRetido).toBe(200);
            expect(memoria.totalAPagar).toBe(6800); // 7.000 − 200
            expect(memoria.totalAntesDoIrrf).toBe(7000);
            expect(memoria.itens.map((item) => item.valorAPagar)).toEqual([3350, 3450]); // 3.500 − 150 e 3.500 − 50
        });

        it('sem a marca de PJ, o total segue cheio', async () => {
            irrfService.calcular.mockResolvedValue({ valorIrrf: 150 });

            const memoria = await service.gerar(dtoBase, 1);

            expect(memoria.totalAPagar).toBe(7000);
            expect(memoria.valorIrrfRetido).toBe(0);
        });

        it('recusa (400) quando falta a tabela de IR, sem gravar nada', async () => {
            irrfService.calcular.mockRejectedValue(new NotFoundException('sem tabela'));

            await expect(service.gerar({ ...dtoBase, locatarioPessoaJuridica: true }, 1)).rejects.toThrow('não há tabela de IR');
            expect(prisma.memoriagrupo.create).not.toHaveBeenCalled();
        });
    });

    describe('recusas', () => {
        it('grupo sem nenhum contrato ativo', async () => {
            contratosService.buscarContratoAtivoDoImovel.mockResolvedValue(null);

            await expect(service.gerar(dtoBase, 1)).rejects.toThrow('Nenhum imóvel deste grupo tem contrato');
        });

        it('lojas do contrato compartilhado com donos diferentes (não há como dividir um aluguel único)', async () => {
            prisma.grupoimovel.findUnique.mockResolvedValue({
                ...grupo,
                imovel: [imovel(1, 'Rua A'), imovel(2, 'Rua B', [{ idLocador: BigInt(77), percentualParticipacao: 100 }])],
            });

            await expect(service.gerar(dtoBase, 1)).rejects.toThrow('proprietários diferentes');
        });

        it('despesa de um contrato que não é deste grupo', async () => {
            despesasService.buscarPorId.mockResolvedValue(despesaDoBanco({ idContratoLocacao: '999' }));

            await expect(
                service.gerar({ ...dtoBase, despesasExtras: [{ origem: 'EXISTENTE', idDespesa: 50 }] }, 1),
            ).rejects.toThrow('não pertence a nenhum contrato ativo deste grupo');
        });

        it('despesa NOVA sem a loja, ou de uma loja sem contrato', async () => {
            await expect(
                service.gerar({ ...dtoBase, despesasExtras: [{ origem: 'NOVA', tipo: 'IPTU', descricao: 'X', valor: 10, dataVencimento: new Date() }] }, 1),
            ).rejects.toThrow('Informe a loja');

            await expect(
                service.gerar({ ...dtoBase, despesasExtras: [{ origem: 'NOVA', idImovel: 4, tipo: 'IPTU', descricao: 'X', valor: 10, dataVencimento: new Date() }] }, 1),
            ).rejects.toThrow('não tem contrato ativo');
        });

        it('aluguel NOVO como despesa extra', async () => {
            await expect(
                service.gerar({ ...dtoBase, despesasExtras: [{ origem: 'NOVA', idImovel: 1, tipo: 'ALUGUEL', descricao: 'X', valor: 10, dataVencimento: new Date() }] }, 1),
            ).rejects.toThrow('já é incluído automaticamente');
        });

        it('faltam os dados de um locador', async () => {
            await expect(service.gerar({ ...dtoBase, proprietarios: [{ idLocador: 10, nome: 'Maria' }] }, 1)).rejects.toThrow('proprietário 20');
        });
    });

    it('devolve a memória existente sem recalcular, e regerar=true a substitui', async () => {
        const existente = { id: 5, idGrupo: 1, nomeGrupo: 'Lojas Centro', competencia: new Date('2026-12-01'), totalAPagar: 1, detalhamento: { blocos: [] }, itens: [], criadoEm: new Date() };
        prisma.memoriagrupo.findUnique.mockResolvedValue(existente);

        const igual = await service.gerar(dtoBase, 1);
        expect(igual.id).toBe(5);
        expect(prisma.memoriagrupo.create).not.toHaveBeenCalled();

        await service.gerar({ ...dtoBase, regerar: true }, 1);
        expect(prisma.memoriagrupo.delete).toHaveBeenCalledWith({ where: { id: 5 } });
        expect(prisma.memoriagrupo.create).toHaveBeenCalled();
    });

    it('a preparação avisa quais lojas estão sem contrato, mas só ali', async () => {
        const preparacao = await service.montarPreparacao(1, new Date('2026-12-01'));

        expect(preparacao.imoveisSemContrato.map((i) => i.id)).toEqual([4]);
        expect(preparacao.contratos.map((c) => c.id)).toEqual(['10', '11']);
        expect(preparacao.contratos[0]).toMatchObject({ compartilhado: true, aluguelDoMes: { valor: 5000 } });
        expect(preparacao.proprietarios.map((p) => p.idLocador).sort()).toEqual(['10', '20']);
    });

    it('404 para grupo inexistente ou memória inexistente', async () => {
        prisma.grupoimovel.findUnique.mockResolvedValue(null);
        await expect(service.gerar(dtoBase, 1)).rejects.toThrow(NotFoundException);

        prisma.memoriagrupo.findUnique.mockResolvedValue(null);
        await expect(service.buscarPorId(9)).rejects.toThrow(NotFoundException);
        expect(BadRequestException).toBeDefined();
    });

    it('o Excel de locatário PJ mostra o total antes do IRRF, o IRRF abatido e o total a depositar já líquido', async () => {
        irrfService.calcular.mockResolvedValueOnce({ valorIrrf: 150 }).mockResolvedValueOnce({ valorIrrf: 50 });
        const memoria = await service.gerar({ ...dtoBase, locatarioPessoaJuridica: true }, 1);
        prisma.memoriagrupo.findUnique.mockResolvedValue({
            ...memoria,
            competencia: new Date('2026-12-01'),
            itens: memoria.itens.map((i: any) => ({ ...i, idLocador: BigInt(i.idLocador) })),
        });

        const { buffer } = await service.gerarExcel(1);

        const planilha = new ExcelJS.Workbook();
        await planilha.xlsx.load(buffer as any);
        const linhas: { rotulo: string; valor: unknown }[] = [];
        planilha.worksheets[0].eachRow((linha) => linhas.push({ rotulo: String(linha.getCell(1).value ?? ''), valor: linha.getCell(2).value }));

        expect(linhas.find((l) => l.rotulo === 'TOTAL ANTES DO I.R.R.F.')?.valor).toBe(7000);
        expect(linhas.find((l) => l.rotulo.startsWith('(-) I.R.R.F. A RETER PELO LOCATÁRIO') && l.valor === -200)).toBeDefined();
        expect(linhas.find((l) => l.rotulo === 'TOTAL DO DEPÓSITO A PAGAR (LOCATÁRIO)')?.valor).toBe(6800);
        // Com PJ não há a nota de "reter no repasse"
        expect(linhas.some((l) => l.rotulo.includes('reter I.R.P.F.'))).toBe(false);
    });

    it('o Excel do grupo é gerado sem erro e traz um arquivo não vazio', async () => {
        const memoria = await service.gerar(dtoBase, 1);
        prisma.memoriagrupo.findUnique.mockResolvedValue({
            ...memoria,
            idLocador: undefined,
            competencia: new Date('2026-12-01'),
            itens: memoria.itens.map((i: any) => ({ ...i, idLocador: BigInt(i.idLocador) })),
        });

        const { buffer, nomeArquivo } = await service.gerarExcel(1);

        expect(buffer.length).toBeGreaterThan(1000);
        expect(nomeArquivo).toBe('Memória Cálculo Lojas Centro Dezembro 2026.xlsx');

        // lê a planilha de volta: títulos em maiúsculas, o contrato único, e nada da loja sem contrato
        const planilha = new ExcelJS.Workbook();
        await planilha.xlsx.load(buffer as any);
        const linhas: string[] = [];
        planilha.worksheets[0].eachRow((linha) => {
            linhas.push(`${linha.getCell(1).value ?? ''} | ${linha.getCell(2).value ?? ''}`);
        });
        const texto = linhas.join(String.fromCharCode(10));

        expect(texto).toContain('MEMÓRIA DE CÁLCULO — LOJAS CENTRO');
        expect(texto).toContain('RUA A, 1 E RUA B, 2 — CONTRATO ÚNICO');
        expect(texto).toContain('ALUGUEL (UM ÚNICO ALUGUEL PARA 2 IMÓVEIS) | 5000');
        expect(texto).toContain('RUA C, 3 | ');
        expect(texto).toContain('TOTAL DO DEPÓSITO A PAGAR (LOCATÁRIO) | 7000');
        expect(texto).not.toContain('RUA D');
    });
});
