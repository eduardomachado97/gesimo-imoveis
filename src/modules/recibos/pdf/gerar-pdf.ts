import PDFDocument from 'pdfkit';
import { readFileSync } from 'fs';
import { join } from 'path';

//Engenharia reversa de um "Demonstrativo de Recebimentos e Pagamentos" real (modelo fornecido pelo
//usuário, de outra imobiliária) — mesma estrutura (cabeçalho, caixa CÓDIGO/CLIENTE/MÊS DE REFERÊNCIA,
//tabela HISTÓRICO com colunas Pagamentos/Recebimentos), com a logomarca trocada para a da Estilo
//Imóveis. A logo é a MESMA imagem usada na Memória de Cálculo e no Informe de Rendimentos.
const CAMINHO_LOGO = join(__dirname, '..', '..', 'memoria-calculo', 'assets', 'logo-estilo-imoveis.jpg');

const NOMES_MESES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const CINZA_CLARO = '#F3F4F6';
const CINZA_BORDA = '#9CA3AF';
const AZUL_ESCURO = '#1F2937';

export interface PessoaReciboPdf {
    nome: string;
    documento?: string | null;
}

export interface RepasseReciboPdf {
    valorBruto: number;
    valorComissao: number;
    valorLiquido: number;
    pendente: boolean;
}

export interface DadosPdfRecibo {
    idImovel: number;
    idLocador: number;
    competencia: string; // "AAAA-MM-DD"
    locador: PessoaReciboPdf;
    locatario: PessoaReciboPdf | null;
    administradora?: PessoaReciboPdf | null;
    imovel: { endereco: string };
    repasse: RepasseReciboPdf;
    dataPagamento: string | null; // "AAAA-MM-DD" ou null se ainda pendente
    //Data em que o repasse foi de fato feito ao locador, vinda da API de Repasses (microsservico
    //api-repasses) — null quando o repasse ainda não foi registrado lá; nesse caso a linha "PAGO /
    //CREDITADO" cai de volta para dataPagamento (ver RecibosService.montarRecibo).
    dataRepasse?: string | null;
}

const moeda = (valor: number) => valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');
const mesAnoBr = (competenciaIso: string) => {
    const [ano, mes] = competenciaIso.split('-');
    return `${NOMES_MESES[Number(mes) - 1]}/${ano}`;
};
const mesAnoCurto = (competenciaIso: string) => competenciaIso.slice(0, 7).split('-').reverse().join('/');

export async function gerarPdfReciboAluguel(dados: DadosPdfRecibo): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margin: 40 });
        const pedacos: Buffer[] = [];
        doc.on('data', (pedaco) => pedacos.push(pedaco));
        doc.on('end', () => resolve(Buffer.concat(pedacos)));
        doc.on('error', reject);

        const larguraUtil = doc.page.width - doc.page.margins.left - doc.page.margins.right;
        const x0 = doc.page.margins.left;

        desenharCabecalho(doc, x0, larguraUtil);
        let y = 140;

        y = desenharCaixaIdentificacao(doc, x0, y, larguraUtil, dados);
        y = desenharHistorico(doc, x0, y + 10, larguraUtil, dados);
        desenharRodape(doc, x0, doc.page.height - 60, larguraUtil);

        doc.end();
    });
}

function desenharCabecalho(doc: PDFKit.PDFDocument, x0: number, largura: number) {
    try {
        doc.image(readFileSync(CAMINHO_LOGO), x0, 25, { width: 85 });
    } catch {
        //Sem a logo, o documento ainda é gerado normalmente — nunca trava a geração por isso.
    }

    const xTextoEsquerda = x0 + 100;
    doc.font('Helvetica-Bold').fontSize(13).fillColor(AZUL_ESCURO).text('Estilo Imóveis', xTextoEsquerda, 36);

    const larguraDireita = 220;
    const xDireita = x0 + largura - larguraDireita;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(AZUL_ESCURO)
        .text('DEMONSTRATIVO DE', xDireita, 28, { width: larguraDireita, align: 'right' })
        .text('RECEBIMENTOS E PAGAMENTOS', xDireita, 42, { width: larguraDireita, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor('#374151')
        .text(`Data: ${dataBr(new Date().toISOString().slice(0, 10))}`, xDireita, 58, { width: larguraDireita, align: 'right' })
        .text('Página 1/1', xDireita, 70, { width: larguraDireita, align: 'right' });

    doc.moveTo(x0, 110).lineTo(x0 + largura, 110).strokeColor(CINZA_BORDA).lineWidth(1).stroke();
}

function desenharCaixaIdentificacao(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number, dados: DadosPdfRecibo): number {
    const larguraCodigo = 70;
    const larguraMes = 150;
    const larguraCliente = largura - larguraCodigo - larguraMes;
    const alturaTitulo = 16;
    const alturaValor = 22;

    const colunas = [
        { titulo: 'CÓDIGO', largura: larguraCodigo, valor: `#${dados.idLocador}` },
        { titulo: 'CLIENTE', largura: larguraCliente, valor: dados.locador.nome },
        { titulo: 'MÊS DE REFERÊNCIA', largura: larguraMes, valor: mesAnoBr(dados.competencia) },
    ];

    let x = x0;
    doc.rect(x0, y, largura, alturaTitulo + alturaValor).strokeColor(CINZA_BORDA).lineWidth(0.75).stroke();
    colunas.forEach((coluna, indice) => {
        if (indice > 0) doc.moveTo(x, y).lineTo(x, y + alturaTitulo + alturaValor).strokeColor(CINZA_BORDA).lineWidth(0.75).stroke();

        doc.rect(x, y, coluna.largura, alturaTitulo).fillColor(CINZA_CLARO).fill();
        doc.font('Helvetica-Bold').fontSize(8).fillColor(AZUL_ESCURO).text(coluna.titulo, x + 6, y + 4, { width: coluna.largura - 12 });
        doc.font('Helvetica-Bold').fontSize(10).fillColor(AZUL_ESCURO).text(coluna.valor, x + 6, y + alturaTitulo + 5, { width: coluna.largura - 12 });

        x += coluna.largura;
    });

    return y + alturaTitulo + alturaValor;
}

function desenharHistorico(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number, dados: DadosPdfRecibo): number {
    const larguraHistorico = largura - 180;
    const larguraValor = 90;
    const colunas = [
        { titulo: 'HISTÓRICO', largura: larguraHistorico },
        { titulo: 'PAGAMENTOS', largura: larguraValor },
        { titulo: 'RECEBIMENTOS', largura: larguraValor },
    ];
    let yAtual = y;

    const desenharCabecalhoTabela = () => {
        let x = x0;
        colunas.forEach((coluna) => {
            doc.rect(x, yAtual, coluna.largura, 16).fillColor(CINZA_CLARO).fill().strokeColor(CINZA_BORDA).lineWidth(0.5).stroke();
            doc.font('Helvetica-Bold').fontSize(8).fillColor(AZUL_ESCURO)
                .text(coluna.titulo, x + 4, yAtual + 4, { width: coluna.largura - 8, align: coluna.titulo === 'HISTÓRICO' ? 'left' : 'right' });
            x += coluna.largura;
        });
        yAtual += 16;
    };

    //Uma linha de texto livre na coluna HISTÓRICO (sem valores nas outras colunas) — usada para os
    //títulos dos blocos (endereço do imóvel, nome do locatário/locador, subtítulos "Recebimentos"/"Pagamentos")
    const linhaTexto = (texto: string, opcoes: { negrito?: boolean; recuo?: number } = {}) => {
        doc.font(opcoes.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(AZUL_ESCURO)
            .text(texto, x0 + (opcoes.recuo ?? 6), yAtual + 4, { width: larguraHistorico - (opcoes.recuo ?? 6) - 6 });
        yAtual += 18;
    };

    //Uma linha de lançamento: data + descrição na coluna HISTÓRICO, valor na coluna PAGAMENTOS ou RECEBIMENTOS
    const linhaLancamento = (data: string | null, descricao: string, valor: number | null, coluna: 'pagamentos' | 'recebimentos') => {
        const altura = 16;
        doc.font('Helvetica').fontSize(8.5).fillColor(AZUL_ESCURO)
            .text(`${dataBr(data)}  ${descricao}`, x0 + 12, yAtual + 3, { width: larguraHistorico - 18 });

        const xPagamentos = x0 + larguraHistorico;
        const xRecebimentos = xPagamentos + larguraValor;
        const textoValor = valor === null ? 'PENDENTE' : moeda(valor);
        const xValor = coluna === 'pagamentos' ? xPagamentos : xRecebimentos;
        doc.font(valor === null ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(valor === null ? '#B45309' : AZUL_ESCURO)
            .text(textoValor, xValor + 4, yAtual + 3, { width: larguraValor - 8, align: 'right' });

        yAtual += altura;
    };

    desenharCabecalhoTabela();
    yAtual += 6;

    //Bloco 1: o imóvel e quem o ocupa — Recebimentos (aluguel do locatário) e Pagamentos (comissão retida)
    linhaTexto(`(${dados.idImovel}) ${dados.imovel.endereco}`, { negrito: true });
    if (dados.locatario) linhaTexto(dados.locatario.nome, { negrito: true, recuo: 18 });

    linhaTexto('Recebimentos', { recuo: 12 });
    linhaLancamento(
        dados.dataPagamento,
        `ALUGUEL   ${mesAnoCurto(dados.competencia)}`,
        dados.repasse.pendente ? null : dados.repasse.valorBruto,
        'recebimentos',
    );

    linhaTexto('Pagamentos', { recuo: 12 });
    linhaLancamento(
        dados.dataPagamento,
        `N/COMISSÃO   ${mesAnoCurto(dados.competencia)}`,
        dados.repasse.pendente ? null : dados.repasse.valorComissao,
        'pagamentos',
    );

    yAtual += 8;

    //Bloco 2: o locador — Pagamentos (valor líquido efetivamente repassado a ele)
    linhaTexto(`(${dados.idLocador}) ${dados.locador.nome}`, { negrito: true });
    linhaTexto('Pagamentos', { recuo: 12 });
    linhaLancamento(
        dados.dataRepasse ?? dados.dataPagamento,
        'PAGO / CREDITADO',
        dados.repasse.pendente ? null : dados.repasse.valorLiquido,
        'pagamentos',
    );

    if (dados.repasse.pendente) {
        yAtual += 6;
        doc.font('Helvetica-Oblique').fontSize(8).fillColor('#B45309')
            .text('O aluguel deste mês ainda não foi confirmado como pago — nenhum valor foi retido ou repassado.', x0 + 6, yAtual, { width: largura - 12 });
        yAtual += 16;
    }

    //Linha de fechamento da tabela
    doc.moveTo(x0, yAtual + 4).lineTo(x0 + largura, yAtual + 4).strokeColor(CINZA_BORDA).lineWidth(0.5).stroke();

    return yAtual + 10;
}

function desenharRodape(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number) {
    doc.font('Helvetica').fontSize(8).fillColor('#6B7280')
        .text('Estilo Imóveis', x0, y, { width: largura, align: 'center' });
}
