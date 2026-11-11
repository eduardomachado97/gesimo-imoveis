import PDFDocument from 'pdfkit';
import { readFileSync } from 'fs';
import { join } from 'path';

//Primitivas de desenho COMPARTILHADAS pelos dois recibos de aluguel (recibos-locador e
//recibos-locatario) — garante que os dois tenham exatamente o mesmo leiaute visual (engenharia
//reversa do "Demonstrativo de Recebimentos e Pagamentos" de outra imobiliária), mesmo vindo de
//módulos diferentes e com conteúdos diferentes. Mudar a aparência de QUALQUER recibo de aluguel
//(cabeçalho, caixa de identificação, tabela de histórico, rodapé) começa aqui.
const CAMINHO_LOGO = join(__dirname, '..', '..', 'memoria-calculo', 'assets', 'logo-estilo-imoveis.jpg');

const NOMES_MESES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const CINZA_CLARO = '#F3F4F6';
const CINZA_BORDA = '#9CA3AF';
const AZUL_ESCURO = '#1F2937';

export const moeda = (valor: number) => valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dataBr = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');
export const mesAnoBr = (competenciaIso: string) => {
    const [ano, mes] = competenciaIso.split('-');
    return `${NOMES_MESES[Number(mes) - 1]}/${ano}`;
};
export const mesAnoCurto = (competenciaIso: string) => competenciaIso.slice(0, 7).split('-').reverse().join('/');

//"tituloLinhas": título do documento, quebrado nas mesmas linhas em que deve ser impresso (cada recibo
//de aluguel chama isto com o seu próprio título — ver recibos-locador/recibos-locatario gerar-pdf.ts).
export function desenharCabecalho(doc: PDFKit.PDFDocument, x0: number, largura: number, tituloLinhas: string[]) {
    try {
        doc.image(readFileSync(CAMINHO_LOGO), x0, 25, { width: 85 });
    } catch {
        //Sem a logo, o documento ainda é gerado normalmente — nunca trava a geração por isso.
    }

    const xTextoEsquerda = x0 + 100;
    doc.font('Helvetica-Bold').fontSize(13).fillColor(AZUL_ESCURO).text('Estilo Imóveis', xTextoEsquerda, 36);

    const larguraDireita = 220;
    const xDireita = x0 + largura - larguraDireita;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(AZUL_ESCURO);
    tituloLinhas.forEach((linha, indice) => {
        doc.text(linha, xDireita, 28 + indice * 14, { width: larguraDireita, align: 'right' });
    });
    const yAposTitulo = 28 + tituloLinhas.length * 14;
    doc.font('Helvetica').fontSize(9).fillColor('#374151')
        .text(`Data: ${dataBr(new Date().toISOString().slice(0, 10))}`, xDireita, yAposTitulo, { width: larguraDireita, align: 'right' })
        .text('Página 1/1', xDireita, yAposTitulo + 12, { width: larguraDireita, align: 'right' });

    doc.moveTo(x0, 110).lineTo(x0 + largura, 110).strokeColor(CINZA_BORDA).lineWidth(1).stroke();
}

export interface IdentificacaoCaixa {
    codigo: string; // ex.: "#10" — identifica quem recebe o recibo (locador OU locatário)
    cliente: string; // nome de quem recebe o recibo
    competencia: string; // "AAAA-MM-DD"
}

export function desenharCaixaIdentificacao(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number, identificacao: IdentificacaoCaixa): number {
    const larguraCodigo = 70;
    const larguraMes = 150;
    const larguraCliente = largura - larguraCodigo - larguraMes;
    const alturaTitulo = 16;
    const alturaValor = 22;

    const colunas = [
        { titulo: 'CÓDIGO', largura: larguraCodigo, valor: identificacao.codigo },
        { titulo: 'CLIENTE', largura: larguraCliente, valor: identificacao.cliente },
        { titulo: 'MÊS DE REFERÊNCIA', largura: larguraMes, valor: mesAnoBr(identificacao.competencia) },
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

export interface LocadorReciboPdf {
    nome: string;
    documento?: string | null;
    percentualParticipacao: number;
}

//Bloco "PROPRIETÁRIO(S) DO IMÓVEL" — só usado no Recibo de Aluguel do LOCATÁRIO (ver
//recibos-locatario/pdf/gerar-pdf.ts): embora o locatário não tenha rateio na dívida dele, o recibo
//precisa deixar claro QUEM são os donos do imóvel. Uma linha por locador, sempre a mesma altura por
//linha — cresce/encolhe sozinho conforme a quantidade de proprietários (posse partilhada ou não).
export function desenharListaLocadores(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number, locadores: LocadorReciboPdf[]): number {
    if (locadores.length === 0) return y;

    doc.font('Helvetica-Bold').fontSize(8).fillColor(AZUL_ESCURO).text('PROPRIETÁRIO(S) DO IMÓVEL', x0, y);
    let yAtual = y + 12;

    locadores.forEach((locador) => {
        const percentual = `${Number(locador.percentualParticipacao).toFixed(2).replace('.', ',')}%`;
        const texto = locador.documento
            ? `${locador.nome} — ${locador.documento} — ${percentual} de posse`
            : `${locador.nome} — ${percentual} de posse`;
        doc.font('Helvetica').fontSize(8.5).fillColor('#374151').text(texto, x0 + 6, yAtual, { width: largura - 12 });
        yAtual += 13;
    });

    return yAtual + 6;
}

export function desenharRodape(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number) {
    doc.font('Helvetica').fontSize(8).fillColor('#6B7280')
        .text('Estilo Imóveis', x0, y, { width: largura, align: 'center' });
}

//Fábrica da tabela HISTÓRICO (3 colunas: Histórico / Pagamentos / Recebimentos). Cada recibo específico
//(locador ou locatário) chama isto uma vez e usa os métodos devolvidos para compor seus próprios blocos
//de conteúdo — o desenho da moldura/cabeçalho da tabela e de cada linha fica idêntico nos dois.
export function iniciarTabelaHistorico(doc: PDFKit.PDFDocument, x0: number, y: number, largura: number) {
    const larguraHistorico = largura - 180;
    const larguraValor = 90;
    let yAtual = y;

    const colunas = [
        { titulo: 'HISTÓRICO', largura: larguraHistorico },
        { titulo: 'PAGAMENTOS', largura: larguraValor },
        { titulo: 'RECEBIMENTOS', largura: larguraValor },
    ];

    let x = x0;
    colunas.forEach((coluna) => {
        doc.rect(x, yAtual, coluna.largura, 16).fillColor(CINZA_CLARO).fill().strokeColor(CINZA_BORDA).lineWidth(0.5).stroke();
        doc.font('Helvetica-Bold').fontSize(8).fillColor(AZUL_ESCURO)
            .text(coluna.titulo, x + 4, yAtual + 4, { width: coluna.largura - 8, align: coluna.titulo === 'HISTÓRICO' ? 'left' : 'right' });
        x += coluna.largura;
    });
    yAtual += 16 + 6;

    //Uma linha de texto livre na coluna HISTÓRICO (sem valores nas outras colunas) — títulos de bloco
    //(endereço do imóvel, nome de uma pessoa, subtítulos "Pagamentos"/"Recebimentos").
    const linhaTexto = (texto: string, opcoes: { negrito?: boolean; recuo?: number } = {}) => {
        doc.font(opcoes.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(AZUL_ESCURO)
            .text(texto, x0 + (opcoes.recuo ?? 6), yAtual + 4, { width: larguraHistorico - (opcoes.recuo ?? 6) - 6 });
        yAtual += 18;
    };

    //Uma linha de lançamento: data + descrição na coluna HISTÓRICO, valor na coluna PAGAMENTOS ou RECEBIMENTOS
    const linhaLancamento = (data: string | null, descricao: string, valor: number | null, coluna: 'pagamentos' | 'recebimentos') => {
        doc.font('Helvetica').fontSize(8.5).fillColor(AZUL_ESCURO)
            .text(`${dataBr(data)}  ${descricao}`, x0 + 12, yAtual + 3, { width: larguraHistorico - 18 });

        const xPagamentos = x0 + larguraHistorico;
        const xRecebimentos = xPagamentos + larguraValor;
        const textoValor = valor === null ? 'PENDENTE' : moeda(valor);
        const xValor = coluna === 'pagamentos' ? xPagamentos : xRecebimentos;
        doc.font(valor === null ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(valor === null ? '#B45309' : AZUL_ESCURO)
            .text(textoValor, xValor + 4, yAtual + 3, { width: larguraValor - 8, align: 'right' });

        yAtual += 16;
    };

    //Aviso em itálico (ex.: mês ainda não confirmado como pago) — texto livre, cor de alerta.
    const linhaAviso = (texto: string) => {
        yAtual += 6;
        doc.font('Helvetica-Oblique').fontSize(8).fillColor('#B45309')
            .text(texto, x0 + 6, yAtual, { width: largura - 12 });
        yAtual += 16;
    };

    const espacar = (pontos = 8) => {
        yAtual += pontos;
    };

    //Fecha a tabela com uma linha divisória e devolve o Y final, para o chamador posicionar o rodapé.
    const finalizar = (): number => {
        doc.moveTo(x0, yAtual + 4).lineTo(x0 + largura, yAtual + 4).strokeColor(CINZA_BORDA).lineWidth(0.5).stroke();
        return yAtual + 10;
    };

    return { linhaTexto, linhaLancamento, linhaAviso, espacar, finalizar };
}
