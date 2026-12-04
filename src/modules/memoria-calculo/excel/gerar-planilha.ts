import ExcelJS from 'exceljs';
import { readFileSync } from 'fs';
import { join } from 'path';

//Gera a Memória de Cálculo em Excel a partir de um registro já persistido (o número que aparece na
//planilha é sempre o que foi gravado no banco no momento da geração — este arquivo só desenha).
//Diferente da planilha manual de referência (duas colunas de locadores lado a lado, um layout que só
//"fecha" bem para números pares de proprietários), aqui os blocos ficam empilhados verticalmente: fica
//organizado e legível para QUALQUER quantidade de proprietários, sem depender de ajuste manual de layout.
//
//Este documento é o AVISO DE COBRANÇA que vai para o LOCATÁRIO — não o repasse ao locador. Por isso o
//I.R.P.F. de cada locador aparece só como nota informativa (para quem for calcular o repasse depois),
//e não reduz o total que está sendo cobrado/depositado — EXCETO quando o locatário é Pessoa Jurídica: ela retém
//e recolhe o IRRF, então o valor é abatido do total a depositar e aparece como linha do cálculo
//(ver docs/memoria-de-calculo.md).

export const MESES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

//Logomarca da imobiliária, desenhada no topo de toda Memória de Cálculo gerada, acima de todo o
//conteúdo dinâmico. "assets/" é copiado para dist/ no build via nest-cli.json ("compilerOptions.assets"),
//então o mesmo caminho relativo funciona tanto rodando de src/ (ts-node) quanto de dist/ (compilado).
export const CAMINHO_LOGO = join(__dirname, '..', 'assets', 'logo-estilo-imoveis.jpg');
export const LOGO_LARGURA_PX = 160;
export const LOGO_ALTURA_PX = 133; // mantém a proporção original da imagem (455x379)
export const LOGO_LINHAS_RESERVADAS = 7; // altura padrão de uma linha (~20px) × 7 ≈ cobre os 133px da logo

export const AZUL_ESCURO = 'FF1F2937';
export const CINZA_CLARO = 'FFF3F4F6';
export const AMARELO = 'FFFFF9C4';
export const BRANCO = 'FFFFFFFF';

export const FORMATO_MOEDA = '"R$" #,##0.00;[RED]-"R$" #,##0.00';

export interface DadosPlanilhaMemoria {
    id: number;
    competencia: string; // AAAA-MM-DD
    valorAluguelBase: number;
    descricaoAluguel?: string | null; // nome da despesa de aluguel usada; ausente em memórias antigas
    totalAPagar: number;
    //Locatário Pessoa Jurídica: totalAPagar já vem sem o IRRF (valorIrrfRetido); totalAntesDoIrrf é o total cheio.
    //Ausentes em memórias antigas (equivale a Pessoa Física: IRRF só informativo).
    locatarioPessoaJuridica?: boolean;
    valorIrrfRetido?: number;
    totalAntesDoIrrf?: number;
    imovelEndereco: string; // ex.: "Rua Buenos Aires, 113, Centro"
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
    reajuste: { indice: string; percentual: number; valorAnterior: number } | null;
    itens: Array<{
        nomeLocador: string;
        documentoLocador: string | null;
        percentualParticipacao: number;
        valorAluguel: number;
        valorReembolsos: number;
        valorDescontos: number;
        valorIrrf: number | null;
        valorAPagar: number;
        detalhesExtras: Array<{ descricao: string; natureza: 'ACRESCIMO' | 'DESCONTO'; valor: number }>;
    }>;
}

export function emMaiusculas(texto: string) {
    return texto.toLocaleUpperCase('pt-BR');
}

export function competenciaPorExtenso(competencia: string) {
    const [ano, mes] = competencia.split('-').map(Number);
    return `${MESES[mes - 1]} de ${ano}`;
}

export async function gerarPlanilhaMemoriaCalculo(dados: DadosPlanilhaMemoria): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GesImo';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Memória de Cálculo', {
        pageSetup: { orientation: 'portrait', fitToPage: true, fitToWidth: 1 },
    });

    sheet.columns = [
        { key: 'a', width: 34 },
        { key: 'b', width: 20 },
        { key: 'c', width: 4 },
        { key: 'd', width: 34 },
    ];

    //Logomarca no topo, acima de todo o conteúdo gerado dinamicamente abaixo
    const logoBuffer = readFileSync(CAMINHO_LOGO);
    const logoId = workbook.addImage({ buffer: logoBuffer as any, extension: 'jpeg' });
    sheet.addImage(logoId, {
        tl: { col: 0, row: 0 } as any,
        ext: { width: LOGO_LARGURA_PX, height: LOGO_ALTURA_PX },
    });

    let linha = LOGO_LINHAS_RESERVADAS + 2; // + 1 linha em branco de respiro antes do cabeçalho

    const escrever = (
        texto: string,
        opcoes: { negrito?: boolean; tamanho?: number; cor?: string; preenchimento?: string; coluna?: number } = {},
    ) => {
        const celula = sheet.getRow(linha).getCell(opcoes.coluna ?? 1);
        celula.value = texto;
        celula.font = { bold: opcoes.negrito ?? false, size: opcoes.tamanho ?? 11, color: { argb: opcoes.cor ?? AZUL_ESCURO } };
        if (opcoes.preenchimento) {
            celula.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opcoes.preenchimento } };
        }
        linha += 1;
        return celula;
    };

    const linhaEmBranco = () => {
        linha += 1;
    };

    //Cabeçalho
    sheet.mergeCells(linha, 1, linha, 4);
    escrever(`MEMÓRIA DE CÁLCULO — ${dados.imovelEndereco}`.toUpperCase(), { negrito: true, tamanho: 13, cor: BRANCO, preenchimento: AZUL_ESCURO, coluna: 1 });
    sheet.getRow(linha - 1).height = 22;
    escrever(`ALUGUEL DE ${competenciaPorExtenso(dados.competencia)}`.toUpperCase(), { negrito: true });
    linhaEmBranco();

    //Um bloco por proprietário, empilhados — funciona para qualquer quantidade de locadores
    for (const item of dados.itens) {
        escrever(`LOCADOR: ${item.nomeLocador} — PART. ${item.percentualParticipacao.toFixed(2).replace('.', ',')}%.`, { negrito: true });
        if (item.documentoLocador) {
            escrever(`CPF/CNPJ: ${item.documentoLocador}`);
        }

        const linhaTabela = (rotulo: string, valor: number, negrito = false, preenchimento?: string) => {
            const linhaAtual = sheet.getRow(linha);
            linhaAtual.getCell(1).value = rotulo;
            const celulaValor = linhaAtual.getCell(2);
            celulaValor.value = valor;
            celulaValor.numFmt = FORMATO_MOEDA;
            [linhaAtual.getCell(1), celulaValor].forEach((c) => {
                c.font = { bold: negrito };
                c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
                if (preenchimento) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: preenchimento } };
            });
            linha += 1;
        };

        //Rótulos das linhas sempre em maiúsculas (preferência do usuário final); o nome do aluguel vem da
        //despesa lançada (ex.: "ALUGUEL DEZEMBRO"), e memórias antigas, sem esse nome, imprimem "ALUGUEL"
        linhaTabela(emMaiusculas(dados.descricaoAluguel || 'Aluguel'), item.valorAluguel);
        for (const extra of item.detalhesExtras) {
            const sinal = extra.natureza === 'DESCONTO' ? -1 : 1;
            linhaTabela(emMaiusculas(extra.descricao), sinal * extra.valor);
        }
        //Este documento é a cobrança ao locatário: o total abaixo NÃO desconta o IRRF do locador — essa
        //retenção só ocorre no repasse da imobiliária ao locador, feito à parte. O valor do IRRF aparece
        //só como nota informativa, fora da caixa somada, para orientar quem for calcular o repasse depois.
        //Com vários proprietários, esta linha é só a parte demonstrativa DESTE locador, não o que o
        //locatário deposita — o depósito é um só, o "TOTAL DO DEPÓSITO" lá embaixo.
        //Locatário PJ: o IRRF deste locador é abatido da parte dele, para as partes continuarem somando o depósito
        if (dados.locatarioPessoaJuridica && item.valorIrrf !== null) {
            linhaTabela('(-) I.R.R.F. A RETER PELO LOCATÁRIO (PJ)', -item.valorIrrf);
        }
        linhaTabela(dados.itens.length > 1 ? 'PARTE DESTE LOCADOR (demonstrativo)' : 'A PAGAR (LOCATÁRIO)', item.valorAPagar, true, CINZA_CLARO);
        if (dados.locatarioPessoaJuridica) {
            //O IRRF já está na conta acima; não há "reter no repasse"
        } else if (item.valorIrrf !== null && item.valorIrrf > 0) {
            escrever(`Obs.: no repasse a este locador, reter I.R.P.F. de ${item.valorIrrf.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`, { tamanho: 9, cor: 'FF6B7280' });
        } else if (item.valorIrrf === null) {
            escrever('Obs.: não há tabela de IR de referência cadastrada para esta competência — I.R.P.F. não calculado.', { tamanho: 9, cor: 'FF6B7280' });
        }
        linhaEmBranco();
    }

    //Resumo do imóvel
    sheet.mergeCells(linha, 1, linha, 2);
    escrever('RESUMO', { negrito: true, tamanho: 12 });

    //"destacar" negrita e pinta de amarelo tanto o rótulo quanto o valor — usado só na linha que o
    //usuário quer que salte aos olhos no resumo (hoje, "Valor a pagar"); as demais linhas do resumo
    //continuam com o rótulo em negrito simples, sem destaque.
    const linhaResumo = (rotulo: string, valor: string, destacar = false) => {
        const celulaRotulo = sheet.getRow(linha).getCell(1);
        const celulaValor = sheet.getRow(linha).getCell(2);
        celulaRotulo.value = rotulo;
        celulaValor.value = valor;
        celulaRotulo.font = { bold: true };

        if (destacar) {
            [celulaRotulo, celulaValor].forEach((celula) => {
                celula.font = { bold: true };
                celula.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AMARELO } };
            });
        }

        linha += 1;
    };

    //"Valor a pagar" é o que o locatário deposita (aluguel + despesas + acréscimos − abatimentos),
    //o mesmo número do "TOTAL DO DEPÓSITO" abaixo. Antes mostrava só o aluguel do contrato sob esse
    //rótulo; o aluguel isolado agora tem a sua própria linha.
    linhaResumo('Aluguel do contrato:', dados.valorAluguelBase.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
    linhaResumo('Valor a pagar:', dados.totalAPagar.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), true);

    if (dados.reajuste) {
        linhaResumo('Reajuste (índice):', dados.reajuste.indice);
        linhaResumo('Variação do índice:', `${dados.reajuste.percentual.toFixed(2).replace('.', ',')}%`);
        linhaResumo('Valor anterior:', dados.reajuste.valorAnterior.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
    }

    //Informativo: soma do IRRF de todos os locadores, a reter no repasse — NÃO integra o total cobrado
    //abaixo, que é o valor que o locatário deve depositar.
    const totalIrrf = dados.itens.reduce((soma, item) => soma + (item.valorIrrf ?? 0), 0);
    if (dados.locatarioPessoaJuridica) {
        linhaResumo('I.R.R.F. retido pelo locatário (PJ):', (dados.valorIrrfRetido ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
    } else if (totalIrrf > 0) {
        linhaResumo('I.R.P.F. a reter no repasse (informativo):', totalIrrf.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
    }
    linhaEmBranco();

    //Locatário PJ: mostra a conta que leva ao total (total antes do IRRF, menos o IRRF que ela retém)
    if (dados.locatarioPessoaJuridica) {
        const linhaDaConta = (rotulo: string, valor: number) => {
            const linhaAtual = sheet.getRow(linha);
            linhaAtual.getCell(1).value = rotulo;
            linhaAtual.getCell(2).value = valor;
            linhaAtual.getCell(2).numFmt = FORMATO_MOEDA;
            [linhaAtual.getCell(1), linhaAtual.getCell(2)].forEach((c) => {
                c.font = { bold: true };
                c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CINZA_CLARO } };
                c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
            });
            linha += 1;
        };

        linhaDaConta('TOTAL ANTES DO I.R.R.F.', dados.totalAntesDoIrrf ?? dados.totalAPagar);
        linhaDaConta('(-) I.R.R.F. A RETER PELO LOCATÁRIO (PJ)', -(dados.valorIrrfRetido ?? 0));
    }

    const linhaTotal = sheet.getRow(linha);
    linhaTotal.getCell(1).value = 'TOTAL DO DEPÓSITO A PAGAR (LOCATÁRIO)';
    linhaTotal.getCell(2).value = dados.totalAPagar;
    linhaTotal.getCell(2).numFmt = FORMATO_MOEDA;
    [linhaTotal.getCell(1), linhaTotal.getCell(2)].forEach((c) => {
        c.font = { bold: true, size: 12, color: { argb: BRANCO } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL_ESCURO } };
        c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    });
    linha += 1;
    if (dados.locatarioPessoaJuridica) {
        escrever('O locatário, Pessoa Jurídica, retém e recolhe o I.R.R.F. dos locadores; deposita-se o valor já abatido.', { tamanho: 9, cor: 'FF6B7280' });
    }
    if (dados.itens.length > 1) {
        escrever('O depósito é feito integralmente na conta abaixo; a divisão entre os locadores é apenas demonstrativa.', { tamanho: 9, cor: 'FF6B7280' });
    }
    linhaEmBranco();

    //Conta para depósito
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
    }

    sheet.getColumn(2).numFmt = FORMATO_MOEDA;

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer as ArrayBuffer);
}
