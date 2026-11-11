import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service'
import { CriarContratoDto, PeriodicidadeReajuste } from '../dto/criar-contrato.dto';
import { AtualizarContratoDto } from '../dto/atualizar-contrato.dto';
import { AplicarReajusteDto, IndiceReajuste } from '../dto/aplicar-reajuste.dto';
import { RenomearContratoDto } from '../dto/renomear-contrato.dto';

const MESES_POR_PERIODICIDADE: Record<PeriodicidadeReajuste, number> = {
    [PeriodicidadeReajuste.MENSAL]: 1,
    [PeriodicidadeReajuste.SEMESTRAL]: 6,
    [PeriodicidadeReajuste.ANUAL]: 12,
};

@Injectable()
export class ContratosService {
    constructor(private readonly prisma: PrismaService) {}

    //Esse método auxiliar foi inserido para evitar que o JSON quebre ao ler o BigInt do MySQL
    private formatarContrato(contrato: any){
        return {
            ...contrato,
            id: contrato.id.toString(),
            idImovel: contrato.idImovel,
            idLocador: contrato.idLocador.toString(),
            idLocatario: contrato.idLocatario.toString(),
        };
    }

    async criar(dados: CriarContratoDto) {
        //Aqui é onde vamos buscar o imóvel no banco de dados para checar regras de negócios
        const imovel = await this.prisma.imovel.findUnique({
            where: {id: dados.idImovel},
            include: {propriedadeimovel: true}
        });

        //Se o imóvel não existir no banco, vamos travar a operação
        if (!imovel){
            throw new NotFoundException(`Imóvel com ID ${dados.idImovel} não encontrado no catálogo`)
        }

        //Se o imóvel existir, mas não estiver DISPONÍVEL, também iremos travar a operação
        if (imovel.status !== 'DISPONIVEL'){
            throw new BadRequestException(`Locação negada. O imóvel atual encontra-se com status: ${imovel.status}`)
        }

        //Se o imóvel já tem proprietários cadastrados (posse partilhada), o locador do contrato
        //precisa ser um deles. Imóveis sem proprietários cadastrados seguem sem essa checagem.
        if (imovel.propriedadeimovel.length > 0) {
            const locadorEProprietario = imovel.propriedadeimovel.some(
                (p) => p.idLocador === BigInt(dados.idLocador)
            );

            if (!locadorEProprietario) {
                throw new BadRequestException(`O locador ${dados.idLocador} não é proprietário do imóvel ${dados.idImovel}.`)
            }
        }

        //Aqui é onde realmente tem início a transição: Tudo aqui dentro PRECISA dar certo ou nada é salvo
        return await this.prisma.$transaction(async (prisma) => {

            //Aqui é onde criamos o contrato
            const novoContrato = await prisma.contratolocacao.create({
                data: {
                    idImovel: dados.idImovel,
                    nome: dados.nome,
                    //Transformando o Number que vem do JSON para BigInt
                    idLocador: BigInt(dados.idLocador),
                    idLocatario: BigInt(dados.idLocatario),
                    dataInicio: dados.dataInicio,
                    dataFim: dados.dataFim,
                    dataReajuste: dados.dataReajuste,
                    periodicidade: dados.periodicidade,
                    valorAluguel: dados.valorAluguel,
                    comissao: dados.comissao,
                    status: 'ATIVO'
                }
            });

            //Aqui atualiza o status do imóvel
            await prisma.imovel.update({
                where: {id: dados.idImovel},
                data: {status: 'ALUGADO'}
            });

            //Aqui acontece o "tratamento" de retorno: o NestJS (JSON) não sabe ler BigInt,
            //por isso, para não quebrar a tela do swagger, convertemos os BigInts gerados para String
            //antes de devolver
            return this.formatarContrato(novoContrato);
        });
    }

    async listarTodos(filtros: { idImovel?: number; idLocatario?: number; idLocador?: number } = {}) {
        const contratos = await this.prisma.contratolocacao.findMany({
            where: {
                ...(filtros.idImovel !== undefined && { idImovel: filtros.idImovel }),
                ...(filtros.idLocatario !== undefined && { idLocatario: BigInt(filtros.idLocatario) }),
                ...(filtros.idLocador !== undefined && { idLocador: BigInt(filtros.idLocador) }),
            },
            include: {
                imovel: {
                    include: { endereco: true } //Traz o imóvel e o endereço acoplados
                }
            },
            //contratoDigitalizado (Bytes) nunca é usado pelo front em nenhuma listagem — só pelo
            //endpoint dedicado de download (ver baixarArquivo) — omitir aqui evita carregar o PDF
            //inteiro de cada contrato pra, na prática, descartá-lo em seguida.
            omit: { contratoDigitalizado: true },
        });

        return contratos.map(contrato => this.formatarContrato(contrato));
    }

    async buscarPorId(id: number){
        //No banco, nosso ID é BigInt, então aqui acontece a conversão para a busca
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(id) },
                include: {
                    imovel: {
                        include: { endereco: true }
                    }
                },
                omit: { contratoDigitalizado: true }, // ver nota em listarTodos
        });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${id} não encontrado.`);
        }

        return this.formatarContrato(contrato);
    }

    //Endereçado ao download do PDF digitalizado anexado (ver uploadDocumento) — espelha
    //DespesasService.baixarComprovante: busca só a coluna do arquivo, nunca bloqueia pelo status do
    //contrato (um contrato ENCERRADO continua com o PDF histórico disponível para download).
    async baixarArquivo(id: number): Promise<Buffer> {
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(id) },
            select: { contratoDigitalizado: true },
        });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${id} não encontrado.`);
        }

        if (!contrato.contratoDigitalizado) {
            throw new NotFoundException(`Este contrato não possui um arquivo PDF anexado.`);
        }

        return Buffer.from(contrato.contratoDigitalizado as any);
    }

    async atualizarDados(id: number, dados: AtualizarContratoDto) {
        const contratoOriginal = await this.prisma.contratolocacao.findUnique({
            where: {id: BigInt(id)}
        });

        if (!contratoOriginal){
            throw new NotFoundException(`Contrato com ID ${id} não encontrado para edição`);
        }

        //Essa regra de contrato permite a edição APENAS de contrato que estão "rolando"
        if (contratoOriginal.status !== 'ATIVO'){
            throw new BadRequestException(`Apenas contratos ATIVOS podem ser editados. Status atual: ${contratoOriginal.status}`);
        }

        //Caso o usuário tenha enviado novos IDs, eles serão transformados em BigInt
        const dadosAtualizacao = {
            ...dados,
            ...(dados.idLocador && {idLocador: BigInt(dados.idLocador)}),
            ...(dados.idLocatario && {idLocatario: BigInt(dados.idLocatario)})
        };

        //Aqui é onde o update é executado
        const contratoAtualizado = await this.prisma.contratolocacao.update({
            where: {id: BigInt(id)},
            data: dadosAtualizacao
        });

        return this.formatarContrato(contratoAtualizado);
    }

    //Renomear é um rótulo de identificação, não um termo financeiro do contrato — por isso fica
    //disponível em QUALQUER status (inclusive ENCERRADO/CANCELADO), diferente de atualizarDados.
    async renomear(id: number, dados: RenomearContratoDto) {
        const contratoOriginal = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(id) },
        });

        if (!contratoOriginal) {
            throw new NotFoundException(`Contrato com ID ${id} não encontrado para renomear.`);
        }

        const contratoAtualizado = await this.prisma.contratolocacao.update({
            where: { id: BigInt(id) },
            data: { nome: dados.nome },
        });

        return this.formatarContrato(contratoAtualizado);
    }

    //Método de rescisão (patch) — "dataRescisao" é quando a locação terminou DE FATO (default: hoje),
    //usada pra sobrescrever a dataFim do contrato. Sem isso, um contrato rescindido antes do prazo
    //ficaria com a data de fim original prevista, que nunca aconteceu de verdade.
    async rescindir(id: number, dataRescisao?: Date) {
        //Primeiro vamos validar se o contrato existe
        const contratoOriginal = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(id)}
        });

        if (!contratoOriginal) {
            throw new NotFoundException(`Contrato com id ${id} não encontrado para rescisão`);
        }

        //Se o contrato já estiver encerrado ou cancelado, impede nova alteração
        if (contratoOriginal.status !== 'ATIVO') {
            throw new BadRequestException(`Operação negada. Esse contrato já se encontra: ${contratoOriginal.status}`)
        }

        const dataFimReal = dataRescisao ?? new Date();

        if (dataFimReal < contratoOriginal.dataInicio) {
            throw new BadRequestException('A data de rescisão não pode ser anterior à data de início do contrato.');
        }

        //Aqui acontece a transação: o contrato é fechado e a casa liberada ao mesmo tempo
        return await this.prisma.$transaction(async (prisma) => {

            //Aqui desliga o contrato e já grava a data real de término no lugar da prevista
            const contratoEncerrado = await prisma.contratolocacao.update({
                where: { id: BigInt(id)},
                data: {status: 'ENCERRADO', dataFim: dataFimReal}
            });

            //Libera o imóvel de volta no catálogo — é esse campo (não nenhuma data do contrato
            //antigo) que o cadastro de um novo contrato checa, então o imóvel fica livre pra
            //realugar imediatamente, mesmo rescindido bem antes do prazo original.
            await prisma.imovel.update({
                where: {id: contratoOriginal.idImovel},
                data: {status: 'DISPONIVEL'}
            });

            return this.formatarContrato(contratoEncerrado);
        })
    }

    //Método desenvolvido para o upload de arquivo (PDF)

    async uploadDocumento(id: number, arquivo: Express.Multer.File) {
        
        //Validando se o arquivo realmente foi enviado
        if(!arquivo){
            throw new BadRequestException('Nenhum arquivo foi enviado na requisição.')
        }

        //Buscando o contrato para garantir que ele existe e está ativo
        const contratoOriginal = await this.prisma.contratolocacao.findUnique({
            where: {id: BigInt(id)}
        });

        if (!contratoOriginal){
            throw new NotFoundException(`Contrato com ID ${id} não encontrado para upload.`);
        }

        if (contratoOriginal.status !== 'ATIVO'){
            throw new BadRequestException(`Upload negado. O contrato se encontra: ${contratoOriginal.status}`);
        }

        //Atualizando apenas a coluna de bytes com o buffer em memória do arquivo
        const contratoAtualizado = await this.prisma.contratolocacao.update({
            where: {id: BigInt(id)},
            data: {
                contratoDigitalizado: Buffer.from(arquivo.buffer) //O Prisma traduz automaticamente o Buffer para LONGBOB
            },
            omit: { contratoDigitalizado: true }, // ver nota em listarTodos — o front nunca precisa do PDF de volta aqui
        });

        return this.formatarContrato(contratoAtualizado);
    }

    private formatarReajuste(reajuste: any) {
        return {
            ...reajuste,
            id: reajuste.id.toString(),
            idContrato: reajuste.idContrato.toString(),
            percentual: Number(reajuste.percentual),
            valorAnterior: Number(reajuste.valorAnterior),
            valorNovo: Number(reajuste.valorNovo),
        };
    }

    //Aplica um reajuste anual: grava o histórico E atualiza o valor vigente do contrato (valorAluguel) na
    //mesma transação, avançando a próxima data de reajuste em 1 ano. O índice em si (IGPM/IPCA/...) não é
    //consultado em lugar nenhum: o percentual (ou o valor novo já calculado) é informado por quem aplica.
    async aplicarReajuste(id: number, dados: AplicarReajusteDto) {
        const contrato = await this.prisma.contratolocacao.findUnique({ where: { id: BigInt(id) } });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${id} não encontrado.`);
        }

        if (contrato.status !== 'ATIVO') {
            throw new BadRequestException(`Apenas contratos ATIVOS podem ser reajustados. Status atual: ${contrato.status}`);
        }

        const valorAnterior = Number(contrato.valorAluguel);
        //Informe percentual OU valorNovo; o outro é derivado, para o histórico sempre ter os dois valores
        let percentual: number;
        let valorNovo: number;

        if (dados.valorNovo !== undefined) {
            valorNovo = Math.round(dados.valorNovo * 100) / 100;
            percentual = valorAnterior > 0 ? Math.round(((valorNovo / valorAnterior - 1) * 100) * 10000) / 10000 : 0;
        } else if (dados.percentual !== undefined) {
            //Decisão do usuário (19/10/2026): reajuste por índice (IGPM/IPCA) só pode ser aplicado com
            //variação POSITIVA — um índice negativo ou zerado não justifica reajuste. Não vale para
            //INCC/OUTRO (continuam livres) nem para "valorNovo" (correção manual explícita do valor).
            if ((dados.indice === IndiceReajuste.IGPM || dados.indice === IndiceReajuste.IPCA) && dados.percentual <= 0) {
                throw new BadRequestException(
                    `A variação do ${dados.indice} informada (${dados.percentual}%) é zero ou negativa; o reajuste não pode ser aplicado.`,
                );
            }

            percentual = dados.percentual;
            valorNovo = Math.round(valorAnterior * (1 + percentual / 100) * 100) / 100;
        } else {
            throw new BadRequestException('Informe "percentual" ou "valorNovo" para aplicar o reajuste.');
        }

        if (valorNovo <= 0) {
            throw new BadRequestException('O novo valor do aluguel deve ser maior que zero.');
        }

        const dataReajuste = dados.dataReajuste ?? contrato.dataReajuste ?? new Date();
        //Próximo aniversário de reajuste: avança conforme a periodicidade do contrato (mensal=1,
        //semestral=6, anual=12 meses) — antes disso era sempre "+1 ano" fixo, errado pra contratos
        //que reajustam com outra frequência.
        const mesesParaAvancar = MESES_POR_PERIODICIDADE[contrato.periodicidade ?? PeriodicidadeReajuste.ANUAL];
        const proximaDataReajuste = new Date(Date.UTC(dataReajuste.getUTCFullYear(), dataReajuste.getUTCMonth() + mesesParaAvancar, dataReajuste.getUTCDate()));

        const [reajusteRegistrado, contratoAtualizado] = await this.prisma.$transaction([
            this.prisma.reajustecontrato.create({
                data: {
                    idContrato: BigInt(id),
                    dataReajuste,
                    indice: dados.indice,
                    percentual,
                    valorAnterior,
                    valorNovo,
                    observacao: dados.observacao,
                },
            }),
            this.prisma.contratolocacao.update({
                where: { id: BigInt(id) },
                data: { valorAluguel: valorNovo, dataReajuste: proximaDataReajuste },
            }),
        ]);

        return {
            reajuste: this.formatarReajuste(reajusteRegistrado),
            contrato: this.formatarContrato(contratoAtualizado),
        };
    }

    async listarReajustes(id: number) {
        const reajustes = await this.prisma.reajustecontrato.findMany({
            where: { idContrato: BigInt(id) },
            orderBy: { dataReajuste: 'desc' },
        });

        return reajustes.map((r) => this.formatarReajuste(r));
    }

    async removerDefinitivo(id: number) {
        const contratoOriginal = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(id) }
        });

        if (!contratoOriginal) {
            throw new NotFoundException(`Contrato com id ${id} não encontrado para exclusão.`);
        }

        await this.prisma.contratolocacao.delete({
            where: { id: BigInt(id) }
        });

        return { message: 'Contrato removido definitivamente com sucesso.' };
    }
}
