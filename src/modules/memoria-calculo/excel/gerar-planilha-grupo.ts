import ExcelJS from 'exceljs';
import { readFileSync } from 'fs';
import {
    AMARELO,
    AZUL_ESCURO,
    BRANCO,
    CAMINHO_LOGO,
    CINZA_CLARO,
    FORMATO_MOEDA,
    LOGO_ALTURA_PX,
    LOGO_LARGURA_PX,
    LOGO_LINHAS_RESERVADAS,
    competenciaPorExtenso,
    emMaiusculas,
} from './gerar-planilha';
import type { BlocoDetalhado, DetalhamentoDoGrupo } from '../services/memoria-grupo.service';

//Gera a Memória de Cálculo de um GRUPO em Excel a partir do registro já persistido (só desenha: tudo que aparece
//foi fotografado no momento da geração). Este documento é o AVISO DE COBRANÇA ao LOCATÁRIO: mostra, loja a loja
//(ou contrato a contrato), de onde vem cada valor, e totaliza num depósito único. Loja sem contrato ativo no mês
//nunca aparece aqui (o aviso fica só na tela de geração). O IRRF de cada locador é só nota informativa para o
//repasse e não reduz o total cobrado — exceto com locatário Pessoa Jurídica, que retém e recolhe o IRRF: aí ele é
//abatido do total a depositar (ver docs/memoria-de-calculo.md).

export interface DadosPlanilhaGrupo {
    nomeGrupo: string;
    competencia: string; // AAAA-MM-DD
    totalAPagar: number;
    //Locatário Pessoa Jurídica: totalAPagar já vem sem o IRRF (valorIrrfRetido); totalAntesDoIrrf é o total cheio
    locatarioPessoaJuridica?: boolean;
    valorIrrfRetido?: number;
    totalAntesDoIrrf?: number;
    detalhamento: DetalhamentoDoGrupo;
    contaBancaria: {
        descricao?: string | null;
        banco?: string | null;
        agencia?: string | null;
        numero?: string | null;
        tipoChavePix?: string | null;
        chavePix?: string | null;
        titular?: string | null;
        documentoTitular?: string | null;
    } | null;
    itens: Array<{
        nomeLocador: string;
        documentoLocador: string | null;
        valorAluguel: number;
        valorReembolsos: number;
        valorDescontos: number;
        valorIrrf: number | null;
        valorAPagar: number;
    }>;
}

const BORDA_FINA = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } } as const;
const moeda = (valor: number) => valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

//Título do bloco: o endereço da loja, ou as lojas que dividem o contrato ("LOJA X E LOJA Y")
function tituloDoBloco(bloco: BlocoDetalhado): string {
    const enderecos = bloco.imoveis.map((imovel) => imovel.endereco);
    const lista = enderecos.length > 1 ? `${enderecos.slice(0, -1).join(', ')} E ${enderecos[enderecos.length - 1]}` : enderecos[0];

    return emMaiusculas(bloco.compartilhado ? `${lista} — CONTRATO ÚNICO` : lista);
}

export async function gerarPlanilhaMemoriaGrupo(dados: DadosPlanilhaGrupo): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GesImo';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Memória de Cálculo', {
        pageSetup: { orientation: 'portrait', fitToPage: true, fitToWidth: 1 },
    });

    sheet.columns = [
        { key: 'a', width: 58 },
        { key: 'b', width: 20 },
        { key: 'c', width: 4 },
        { key: 'd', width: 20 },
    ];

    const logoId = workbook.addImage({ buffer: readFileSync(CAMINHO_LOGO) as any, extension: 'jpeg' });
    sheet.addImage(logoId, { tl: { col: 0, row: 0 } as any, ext: { width: LOGO_LARGURA_PX, height: LOGO_ALTURA_PX } });

    let linha = LOGO_LINHAS_RESERVADAS + 2;

    const escrever = (
        texto: string,
        opcoes: { negrito?: boolean; tamanho?: number; cor?: string; preenchimento?: string } = {},
    ) => {
        const celula = sheet.getRow(linha).getCell(1);
        celula.value = texto;
        celula.font = { bold: opcoes.negrito ?? false, size: opcoes.tamanho ?? 11, color: { argb: opcoes.cor ?? AZUL_ESCURO } };
        if (opcoes.preenchimento) {
            celula.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opcoes.preenchimento } };
        }
        linha += 1;
    };

    const linhaEmBranco = () => {
        linha += 1;
    };

    const linhaTabela = (rotulo: string, valor: number, negrito = false, preenchimento?: string) => {
        const linhaAtual = sheet.getRow(linha);
        linhaAtual.getCell(1).value = rotulo;
        linhaAtual.getCell(2).value = valor;
        linhaAtual.getCell(2).numFmt = FORMATO_MOEDA;
        [linhaAtual.getCell(1), linhaAtual.getCell(2)].forEach((celula) => {
            celula.font = { bold: negrito };
            celula.border = BORDA_FINA;
            if (preenchimento) celula.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: preenchimento } };
        });
        linhaAtual.getCell(1).alignment = { wrapText: true, vertical: 'top' };
        linha += 1;
    };

    //Cabeçalho
    sheet.mergeCells(linha, 1, linha, 4);
    escrever(`MEMÓRIA DE CÁLCULO — ${dados.nomeGrupo}`.toUpperCase(), { negrito: true, tamanho: 13, cor: BRANCO, preenchimento: AZUL_ESCURO });
    sheet.getRow(linha - 1).height = 22;
    escrever(`ALUGUEL DE ${competenciaPorExtenso(dados.competencia)}`.toUpperCase(), { negrito: true });
    linhaEmBranco();

    //Um bloco por contrato: a cobrança ao locatário, loja a loja
    for (const bloco of dados.detalhamento.blocos) {
        escrever(tituloDoBloco(bloco), { negrito: true });

        const nomeDoAluguel = emMaiusculas(bloco.aluguel.descricao || 'Aluguel');
        linhaTabela(bloco.compartilhado ? `${nomeDoAluguel} (UM ÚNICO ALUGUEL PARA ${bloco.imoveis.length} IMÓVEIS)` : nomeDoAluguel, bloco.aluguel.valor);

        for (const despesa of bloco.despesas) {
            //Num contrato compartilhado, a despesa diz de qual loja é
            const loja = bloco.compartilhado && despesa.endereco ? ` (${despesa.endereco})` : '';
            linhaTabela(emMaiusculas(`${despesa.descricao}${loja}`), despesa.valor);
        }

        for (const ajuste of bloco.ajustes) {
            const loja = bloco.compartilhado && ajuste.endereco ? ` (${ajuste.endereco})` : '';
            linhaTabela(emMaiusculas(`${ajuste.descricao}${loja}`), ajuste.tipo === 'DESCONTO' ? -ajuste.valor : ajuste.valor);
        }

        linhaTabela('SUBTOTAL', bloco.subtotal, true, CINZA_CLARO);
        linhaEmBranco();
    }

    //Abatimentos e acréscimos do grupo todo
    if (dados.detalhamento.ajustesDoGrupo.length > 0) {
        escrever('ABATIMENTOS E ACRÉSCIMOS DO GRUPO', { negrito: true });
        for (const ajuste of dados.detalhamento.ajustesDoGrupo) {
            linhaTabela(emMaiusculas(ajuste.descricao), ajuste.tipo === 'DESCONTO' ? -ajuste.valor : ajuste.valor);
        }
        linhaEmBranco();
    }

    //Locatário PJ: a conta que leva ao total (total antes do IRRF, menos o IRRF que ela retém)
    if (dados.locatarioPessoaJuridica) {
        linhaTabela('TOTAL ANTES DO I.R.R.F.', dados.totalAntesDoIrrf ?? dados.totalAPagar, true, CINZA_CLARO);
        linhaTabela('(-) I.R.R.F. A RETER PELO LOCATÁRIO (PJ)', -(dados.valorIrrfRetido ?? 0), true, CINZA_CLARO);
    }

    //Total e conta logo depois do que foi cobrado, antes do demonstrativo por locador
    const linhaTotal = sheet.getRow(linha);
    linhaTotal.getCell(1).value = 'TOTAL DO DEPÓSITO A PAGAR (LOCATÁRIO)';
    linhaTotal.getCell(2).value = dados.totalAPagar;
    linhaTotal.getCell(2).numFmt = FORMATO_MOEDA;
    [linhaTotal.getCell(1), linhaTotal.getCell(2)].forEach((celula) => {
        celula.font = { bold: true, size: 12, color: { argb: BRANCO } };
        celula.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL_ESCURO } };
        celula.border = BORDA_FINA;
    });
    linha += 1;
    if (dados.locatarioPessoaJuridica) {
        escrever('O locatário, Pessoa Jurídica, retém e recolhe o I.R.R.F. dos locadores; deposita-se o valor já abatido.', { tamanho: 9, cor: 'FF6B7280' });
    }
    escrever('O depósito é feito integralmente na conta abaixo; a divisão entre os locadores é apenas demonstrativa.', { tamanho: 9, cor: 'FF6B7280' });
    linhaEmBranco();

    if (dados.contaBancaria) {
        const conta = dados.contaBancaria;
        sheet.mergeCells(linha, 1, linha, 2);
        escrever('CONTA PARA DEPÓSITO', { negrito: true, tamanho: 12, preenchimento: AMARELO });
        if (conta.descricao) escrever(conta.descricao);
        if (conta.banco) escrever(`Banco: ${conta.banco}`);
        if (conta.agencia) escrever(`Agência: ${conta.agencia}`);
        if (conta.numero) escrever(`Conta: ${conta.numero}`);
        if (conta.chavePix) escrever(`Chave PIX${conta.tipoChavePix ? ` (${conta.tipoChavePix})` : ''}: ${conta.chavePix}`);
        if (conta.titular) escrever(`Titular: ${conta.titular}`);
        if (conta.documentoTitular) escrever(`CPF/CNPJ: ${conta.documentoTitular}`);
        linhaEmBranco();
    }

    //Demonstrativo por locador: a soma do que ele recebe em todas as lojas do grupo
    escrever('DEMONSTRATIVO POR LOCADOR (SOMA DE TODAS AS LOJAS)', { negrito: true, tamanho: 12 });
    for (const item of dados.itens) {
        escrever(`LOCADOR: ${item.nomeLocador}${item.documentoLocador ? ` — CPF/CNPJ ${item.documentoLocador}` : ''}`.toUpperCase(), { negrito: true });
        linhaTabela('ALUGUEL (PARTE DESTE LOCADOR)', item.valorAluguel);
        if (item.valorReembolsos > 0) linhaTabela('DESPESAS E ACRÉSCIMOS (PARTE DESTE LOCADOR)', item.valorReembolsos);
        if (item.valorDescontos > 0) linhaTabela('ABATIMENTOS (PARTE DESTE LOCADOR)', -item.valorDescontos);
        if (dados.locatarioPessoaJuridica && item.valorIrrf !== null) {
            linhaTabela('(-) I.R.R.F. A RETER PELO LOCATÁRIO (PJ)', -item.valorIrrf);
        }
        linhaTabela(dados.itens.length > 1 ? 'PARTE DESTE LOCADOR (demonstrativo)' : 'A PAGAR (LOCATÁRIO)', item.valorAPagar, true, CINZA_CLARO);

        if (dados.locatarioPessoaJuridica) {
            //O IRRF já está na conta acima; não há "reter no repasse"
        } else if (item.valorIrrf !== null && item.valorIrrf > 0) {
            escrever(`Obs.: no repasse a este locador, reter I.R.P.F. de ${moeda(item.valorIrrf)} (sobre o total recebido em todas as lojas)`, { tamanho: 9, cor: 'FF6B7280' });
        } else if (item.valorIrrf === null) {
            escrever('Obs.: não há tabela de IR de referência cadastrada para esta competência — I.R.P.F. não calculado.', { tamanho: 9, cor: 'FF6B7280' });
        }
        linhaEmBranco();
    }

    //Reajustes aplicados nesta competência
    if (dados.detalhamento.reajustes.length > 0) {
        escrever('REAJUSTES', { negrito: true, tamanho: 12 });
        for (const reajuste of dados.detalhamento.reajustes) {
            escrever(emMaiusculas(`${reajuste.nomeContrato ?? `Contrato ${reajuste.idContrato}`}: ${reajuste.indice} ${reajuste.percentual.toFixed(2).replace('.', ',')}% (valor anterior ${moeda(reajuste.valorAnterior)})`));
        }
        linhaEmBranco();
    }

    const totalIrrf = dados.itens.reduce((soma, item) => soma + (item.valorIrrf ?? 0), 0);
    if (!dados.locatarioPessoaJuridica && totalIrrf > 0) {
        escrever(`I.R.P.F. a reter no repasse, soma dos locadores (informativo): ${moeda(totalIrrf)}`, { tamanho: 9, cor: 'FF6B7280' });
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer as ArrayBuffer);
}
