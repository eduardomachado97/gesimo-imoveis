import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service'
import { CriarContratoDto, PeriodicidadeReajuste } from '../dto/criar-contrato.dto';
import { AtualizarContratoDto } from '../dto/atualizar-contrato.dto';
import { AplicarReajusteDto, IndiceReajuste } from '../dto/aplicar-reajuste.dto';
import { RenomearContratoDto } from '../dto/renomear-contrato.dto';
import { CriarAditivoDto } from '../dto/criar-aditivo.dto';
import { AtualizarAditivoDto } from '../dto/atualizar-aditivo.dto';
import { formatarEnderecoDoImovel } from '../../../common/utils/formatar-endereco';

//Cliente do Prisma usado dentro de uma $transaction (só os delegates que a sincronização precisa).
type ClienteTransacional = Pick<PrismaService, 'contratolocacao' | 'aditivocontrato'>;

//Tudo que o contrato carrega para saber QUAIS imóveis ele cobre (o principal mais os adicionais)
const INCLUIR_IMOVEIS_ADICIONAIS = { select: { idImovel: true }, orderBy: { id: 'asc' as const } };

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
        //A relação vem do Prisma como "aditivocontrato"; a API a expõe como "aditivos" (só presente
        //quando a consulta a incluiu, ou seja, na listagem).
        //Idem para os co-locatários: a relação "locatarioadicional" vira "locatariosAdicionais", uma lista
        //só de IDs (os nomes são resolvidos pelo front, o dono desses dados é outro serviço).
        //Idem para os imóveis a mais de um contrato compartilhado: "imoveisAdicionais" é só a lista de IDs
        //(o imóvel principal continua em "idImovel").
        const { aditivocontrato, locatarioadicional, contratoimoveladicional, ...dadosDoContrato } = contrato;

        return {
            ...dadosDoContrato,
            id: contrato.id.toString(),
            idImovel: contrato.idImovel,
            idLocador: contrato.idLocador.toString(),
            idLocatario: contrato.idLocatario.toString(),
            ...(aditivocontrato && { aditivos: aditivocontrato.map((aditivo: any) => this.formatarAditivo(aditivo)) }),
            ...(locatarioadicional && {
                locatariosAdicionais: locatarioadicional.map((vinculo: any) => vinculo.idLocatario.toString()),
            }),
            ...(contratoimoveladicional && {
                imoveisAdicionais: contratoimoveladicional.map((vinculo: any) => vinculo.idImovel as number),
            }),
        };
    }

    private formatarAditivo(aditivo: any) {
        return {
            ...aditivo,
            id: aditivo.id.toString(),
            idContrato: aditivo.idContrato.toString(),
        };
    }

    //Confere que o imóvel pode receber este contrato: existe, está DISPONÍVEL e, se tem proprietários
    //cadastrados, o locador do contrato é um deles. Devolve o imóvel (com a posse) para quem precisar.
    private async validarImovelParaContrato(idImovel: number, idLocador: number) {
        const imovel = await this.prisma.imovel.findUnique({
            where: { id: idImovel },
            include: { propriedadeimovel: true },
        });

        //Se o imóvel não existir no banco, vamos travar a operação
        if (!imovel) {
            throw new NotFoundException(`Imóvel com ID ${idImovel} não encontrado no catálogo`);
        }

        //Se o imóvel existir, mas não estiver DISPONÍVEL, também iremos travar a operação
        if (imovel.status !== 'DISPONIVEL') {
            throw new BadRequestException(`Locação negada. O imóvel ${idImovel} encontra-se com status: ${imovel.status}`);
        }

        //Se o imóvel já tem proprietários cadastrados (posse partilhada), o locador do contrato
        //precisa ser um deles. Imóveis sem proprietários cadastrados seguem sem essa checagem.
        if (imovel.propriedadeimovel.length > 0) {
            const locadorEProprietario = imovel.propriedadeimovel.some((p) => p.idLocador === BigInt(idLocador));

            if (!locadorEProprietario) {
                throw new BadRequestException(`O locador ${idLocador} não é proprietário do imóvel ${idImovel}.`);
            }
        }

        return imovel;
    }

    async criar(dados: CriarContratoDto) {
        //Contrato compartilhado: os demais imóveis vêm em "idsImoveisAdicionais"; sem repetir o principal
        //nem repetir entre si
        const idsAdicionais = dados.idsImoveisAdicionais ?? [];
        const todosOsIds = [dados.idImovel, ...idsAdicionais];
        if (new Set(todosOsIds).size !== todosOsIds.length) {
            throw new BadRequestException('Um imóvel não pode aparecer mais de uma vez no mesmo contrato.');
        }

        for (const idImovel of todosOsIds) {
            await this.validarImovelParaContrato(idImovel, dados.idLocador);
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
                    status: 'ATIVO',
                    ...(idsAdicionais.length > 0 && {
                        contratoimoveladicional: { create: idsAdicionais.map((idImovel) => ({ idImovel })) },
                    }),
                },
                include: { contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS },
            });

            //Aqui atualiza o status de todos os imóveis cobertos pelo contrato
            await prisma.imovel.updateMany({
                where: { id: { in: todosOsIds } },
                data: { status: 'ALUGADO' },
            });

            //Aqui acontece o "tratamento" de retorno: o NestJS (JSON) não sabe ler BigInt,
            //por isso, para não quebrar a tela do swagger, convertemos os BigInts gerados para String
            //antes de devolver
            return this.formatarContrato(novoContrato);
        });
    }

    async listarTodos(filtros: { idImovel?: number; idLocatario?: number; idLocador?: number; status?: string } = {}) {
        const contratos = await this.prisma.contratolocacao.findMany({
            where: {
                //Contrato apagado (exclusão lógica) só aparece com "status=INATIVO" explícito (tela de
                //reativação do ADMIN); em qualquer outro caso fica de fora, como nos imóveis.
                //"status=ATIVO" (usado para contar contratos vigentes de um locatário) restringe a esse
                //status; qualquer outro valor desconhecido cai no padrão.
                status: filtros.status === 'INATIVO' || filtros.status === 'ATIVO'
                    ? filtros.status
                    : { not: 'INATIVO' },
                ...(filtros.idLocador !== undefined && { idLocador: BigInt(filtros.idLocador) }),
                AND: [
                    //Um contrato compartilhado também "tem" cada imóvel adicional: aparece ao filtrar por ele.
                    ...(filtros.idImovel !== undefined
                        ? [{ OR: [{ idImovel: filtros.idImovel }, { contratoimoveladicional: { some: { idImovel: filtros.idImovel } } }] }]
                        : []),
                    //Um co-locatário também "tem" o contrato: ele aparece ao filtrar pela pessoa.
                    ...(filtros.idLocatario !== undefined
                        ? [{
                              OR: [
                                  { idLocatario: BigInt(filtros.idLocatario) },
                                  { locatarioadicional: { some: { idLocatario: BigInt(filtros.idLocatario) } } },
                              ],
                          }]
                        : []),
                ],
            },
            include: {
                imovel: {
                    include: { endereco: true } //Traz o imóvel e o endereço acoplados
                },
                //Os aditivos vêm junto (sem o PDF) para a tela montar a linha expansível do contrato
                //sem uma requisição por contrato.
                aditivocontrato: {
                    where: { status: 'ATIVO' },
                    select: { id: true, idContrato: true, dataInicio: true, dataFim: true, prorrogacao: true, criadoEm: true },
                    orderBy: { dataInicio: 'asc' },
                },
                locatarioadicional: { select: { idLocatario: true }, orderBy: { id: 'asc' } },
                contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS,
            },
            //contratoDigitalizado (Bytes) nunca é usado pelo front em nenhuma listagem — só pelo
            //endpoint dedicado de download (ver baixarArquivo) — omitir aqui evita carregar o PDF
            //inteiro de cada contrato pra, na prática, descartá-lo em seguida.
            omit: { contratoDigitalizado: true },
        });

        return contratos.map(contrato => this.formatarContrato(contrato));
    }

    //Vincula mais uma pessoa a um contrato que já existe (contrato alugado por mais de um locatário).
    //O contrato precisa estar ATIVO, e a pessoa não pode já ser o locatário principal nem repetir.
    async adicionarLocatario(idContrato: number, idLocatario: number) {
        const contrato = await this.prisma.contratolocacao.findUnique({ where: { id: BigInt(idContrato) } });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${idContrato} não encontrado.`);
        }

        if (contrato.status !== 'ATIVO') {
            throw new BadRequestException(`Apenas contratos ATIVOS aceitam novos locatários. Status atual: ${contrato.status}`);
        }

        if (contrato.idLocatario === BigInt(idLocatario)) {
            throw new BadRequestException('Este locatário já é o locatário principal do contrato.');
        }

        const jaVinculado = await this.prisma.locatarioadicional.findFirst({
            where: { idContrato: contrato.id, idLocatario: BigInt(idLocatario) },
        });

        if (jaVinculado) {
            throw new BadRequestException('Este locatário já está vinculado ao contrato.');
        }

        await this.prisma.locatarioadicional.create({
            data: { idContrato: contrato.id, idLocatario: BigInt(idLocatario) },
        });

        return this.buscarPorId(idContrato);
    }

    async removerLocatarioAdicional(idContrato: number, idLocatario: number) {
        const contrato = await this.prisma.contratolocacao.findUnique({ where: { id: BigInt(idContrato) } });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${idContrato} não encontrado.`);
        }

        const { count } = await this.prisma.locatarioadicional.deleteMany({
            where: { idContrato: contrato.id, idLocatario: BigInt(idLocatario) },
        });

        if (count === 0) {
            throw new NotFoundException(`O locatário ${idLocatario} não é um co-locatário do contrato ${idContrato}.`);
        }

        return this.buscarPorId(idContrato);
    }

    //IDs de todos os imóveis que o contrato cobre: o principal (idImovel) mais os adicionais de um
    //contrato compartilhado. Recebe o contrato com "contratoimoveladicional" incluído.
    private idsDosImoveisDoContrato(contrato: { idImovel: number; contratoimoveladicional?: { idImovel: number }[] }): number[] {
        return [contrato.idImovel, ...(contrato.contratoimoveladicional ?? []).map((vinculo) => vinculo.idImovel)];
    }

    //Inclui mais um imóvel num contrato ATIVO (ex.: a loja ao lado passa a ser coberta pelo mesmo contrato).
    //O imóvel precisa estar DISPONÍVEL e ter o locador do contrato entre os proprietários.
    async adicionarImovel(idContrato: number, idImovel: number) {
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(idContrato) },
            include: { contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS },
        });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${idContrato} não encontrado.`);
        }

        if (contrato.status !== 'ATIVO') {
            throw new BadRequestException(`Apenas contratos ATIVOS aceitam novos imóveis. Status atual: ${contrato.status}`);
        }

        if (this.idsDosImoveisDoContrato(contrato).includes(idImovel)) {
            throw new BadRequestException('Este imóvel já faz parte do contrato.');
        }

        await this.validarImovelParaContrato(idImovel, Number(contrato.idLocador));

        await this.prisma.$transaction(async (prisma) => {
            await prisma.contratoimoveladicional.create({ data: { idContrato: contrato.id, idImovel } });
            await prisma.imovel.update({ where: { id: idImovel }, data: { status: 'ALUGADO' } });
        });

        return this.buscarPorId(idContrato);
    }

    //Tira um imóvel de um contrato compartilhado ATIVO e o devolve a DISPONÍVEL; o contrato continua
    //valendo para os demais ("encerrar só uma loja"). Se o imóvel removido era o principal, outro imóvel
    //do contrato assume esse papel. Um contrato com um imóvel só não usa isto: é rescindido.
    async removerImovel(idContrato: number, idImovel: number) {
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(idContrato) },
            include: { contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS },
        });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${idContrato} não encontrado.`);
        }

        if (contrato.status !== 'ATIVO') {
            throw new BadRequestException(`Apenas contratos ATIVOS podem perder um imóvel. Status atual: ${contrato.status}`);
        }

        const idsDoContrato = this.idsDosImoveisDoContrato(contrato);

        if (!idsDoContrato.includes(idImovel)) {
            throw new NotFoundException(`O imóvel ${idImovel} não faz parte do contrato ${idContrato}.`);
        }

        if (idsDoContrato.length === 1) {
            throw new BadRequestException('Este contrato cobre um único imóvel. Para encerrá-lo, rescinda o contrato.');
        }

        await this.prisma.$transaction(async (prisma) => {
            if (contrato.idImovel === idImovel) {
                //O principal saiu: o primeiro adicional é promovido (e deixa de ser "adicional")
                const [novoPrincipal] = contrato.contratoimoveladicional;
                await prisma.contratoimoveladicional.deleteMany({ where: { idContrato: contrato.id, idImovel: novoPrincipal.idImovel } });
                await prisma.contratolocacao.update({ where: { id: contrato.id }, data: { idImovel: novoPrincipal.idImovel } });
            } else {
                await prisma.contratoimoveladicional.deleteMany({ where: { idContrato: contrato.id, idImovel } });
            }

            await prisma.imovel.updateMany({ where: { id: idImovel, status: 'ALUGADO' }, data: { status: 'DISPONIVEL' } });
        });

        return this.buscarPorId(idContrato);
    }

    //Une num só contrato o que foi cadastrado uma vez em cada loja (o mesmo contrato com o mesmo aluguel lançado
    //em vários imóveis, antes de existir o contrato compartilhado). Os contratos duplicados recebem a exclusão
    //lógica (como o "Apagar") e a loja de cada um passa a ser coberta pelo contrato que FICA, que continua com o
    //valor, a vigência e o PDF dele. Tudo numa transação: ou unifica tudo, ou não muda nada.
    //Os imóveis continuam ALUGADOS o tempo todo (não passam por DISPONÍVEL). Para desfazer: "Tirar do contrato" na
    //loja e, se quiser o contrato duplicado de volta, o ADMIN o reativa.
    async unificarContratos(idContratoQueFica: number, idsContratosDuplicados: number[]) {
        if (idsContratosDuplicados.length === 0) {
            throw new BadRequestException('Informe ao menos um contrato duplicado para unificar.');
        }

        if (new Set(idsContratosDuplicados).size !== idsContratosDuplicados.length) {
            throw new BadRequestException('Há contratos repetidos na lista de duplicados.');
        }

        if (idsContratosDuplicados.includes(idContratoQueFica)) {
            throw new BadRequestException('O contrato que fica não pode estar na lista de duplicados.');
        }

        const idsPedidos = [idContratoQueFica, ...idsContratosDuplicados];
        const contratosEncontrados = await this.prisma.contratolocacao.findMany({
            where: { id: { in: idsPedidos.map((id) => BigInt(id)) } },
            include: {
                contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS,
                imovel: { include: { propriedadeimovel: true, endereco: true } },
            },
            omit: { contratoDigitalizado: true },
        });

        const contratoPorId = new Map(contratosEncontrados.map((contrato) => [Number(contrato.id), contrato]));
        const idsFaltando = idsPedidos.filter((id) => !contratoPorId.has(id));
        if (idsFaltando.length > 0) {
            throw new NotFoundException(`Contrato(s) não encontrado(s): ${idsFaltando.join(', ')}.`);
        }

        const contratoQueFica = contratoPorId.get(idContratoQueFica)!;
        const duplicados = idsContratosDuplicados.map((id) => contratoPorId.get(id)!);

        if (contratoQueFica.status !== 'ATIVO') {
            throw new BadRequestException(`O contrato que fica precisa estar ATIVO. Status atual: ${contratoQueFica.status}`);
        }

        const donosDoContratoQueFica = this.assinaturaDosProprietarios(contratoQueFica.imovel.propriedadeimovel);

        for (const duplicado of duplicados) {
            const enderecoDaLoja = formatarEnderecoDoImovel(duplicado.imovel.endereco);

            if (duplicado.status !== 'ATIVO') {
                throw new BadRequestException(`O contrato ${duplicado.id} (${enderecoDaLoja}) não está ATIVO.`);
            }

            if (duplicado.contratoimoveladicional.length > 0) {
                throw new BadRequestException(`O contrato ${duplicado.id} já cobre mais de uma loja: não é um contrato duplicado de uma loja só.`);
            }

            if (duplicado.idLocatario !== contratoQueFica.idLocatario || duplicado.idLocador !== contratoQueFica.idLocador) {
                throw new BadRequestException(
                    `O contrato ${duplicado.id} (${enderecoDaLoja}) tem locador ou locatário diferente do contrato que fica: não é uma duplicidade.`,
                );
            }

            //As lojas de um contrato compartilhado precisam ter os mesmos donos, senão a memória do grupo não
            //consegue dividir um aluguel único: melhor recusar agora do que deixar para a hora de gerar.
            if (this.assinaturaDosProprietarios(duplicado.imovel.propriedadeimovel) !== donosDoContratoQueFica) {
                throw new BadRequestException(
                    `A loja ${enderecoDaLoja} tem proprietários ou percentuais diferentes dos do contrato que fica. Acerte a posse antes de unificar.`,
                );
            }
        }

        await this.prisma.$transaction(async (prisma) => {
            for (const duplicado of duplicados) {
                await prisma.contratolocacao.update({
                    where: { id: duplicado.id },
                    data: { status: 'INATIVO', statusAnteriorInativacao: 'ATIVO' },
                });

                await prisma.contratoimoveladicional.create({ data: { idContrato: contratoQueFica.id, idImovel: duplicado.idImovel } });
            }
        });

        return this.buscarPorId(idContratoQueFica);
    }

    //Identifica o conjunto de donos (locador + percentual) de um imóvel, independente da ordem
    private assinaturaDosProprietarios(proprietarios: { idLocador: bigint; percentualParticipacao: unknown }[]): string {
        return proprietarios
            .map((proprietario) => `${proprietario.idLocador}:${Number(proprietario.percentualParticipacao)}`)
            .sort()
            .join('|');
    }

    //Encerra o que estiver valendo para um imóvel: contrato de um imóvel só é rescindido; num contrato
    //compartilhado, só este imóvel sai e o contrato segue para os demais. Sem contrato ATIVO, devolve null.
    //Usado pelos grupos (tirar uma loja do grupo / encerrar todos os contratos de uma vez).
    async encerrarContratoDoImovel(idImovel: number, dataRescisao?: Date) {
        const contratoAtivo = await this.buscarContratoAtivoDoImovel(idImovel);

        if (!contratoAtivo) return null;

        const idContrato = Number(contratoAtivo.id);
        if (this.idsDosImoveisDoContrato(contratoAtivo).length > 1) {
            return this.removerImovel(idContrato, idImovel);
        }

        return this.rescindir(idContrato, dataRescisao);
    }

    //O contrato ATIVO que cobre o imóvel, seja como principal ou como adicional de um compartilhado
    async buscarContratoAtivoDoImovel(idImovel: number) {
        return this.prisma.contratolocacao.findFirst({
            where: {
                status: 'ATIVO',
                OR: [{ idImovel }, { contratoimoveladicional: { some: { idImovel } } }],
            },
            include: { contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS },
            omit: { contratoDigitalizado: true },
        });
    }

    async buscarPorId(id: number){
        //No banco, nosso ID é BigInt, então aqui acontece a conversão para a busca
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(id) },
                include: {
                    imovel: {
                        include: { endereco: true }
                    },
                    locatarioadicional: { select: { idLocatario: true }, orderBy: { id: 'asc' } },
                    contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS,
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

        //Com uma prorrogação por aditivo em vigor, o dataFim do contrato é ditado pelo aditivo: mudar a
        //data aqui seria desfeito na próxima sincronização. Reenviar a mesma data (o formulário sempre
        //reenvia) é aceito; uma data diferente exige mexer no aditivo.
        const dataFimMudou = dados.dataFim !== undefined && dados.dataFim?.getTime() !== contratoOriginal.dataFim?.getTime();
        if (contratoOriginal.dataFimOriginal && dataFimMudou) {
            throw new BadRequestException('A vigência deste contrato é ditada por um aditivo de prorrogação. Edite ou apague o aditivo para alterar a data de fim.');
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
            where: { id: BigInt(id)},
            include: { contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS },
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
            //Num contrato compartilhado, encerrar o contrato libera TODOS os imóveis que ele cobria
            await prisma.imovel.updateMany({
                where: {id: {in: this.idsDosImoveisDoContrato(contratoOriginal)}},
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

    //Dá ao contrato a vigência ditada pelos aditivos: o aditivo de PRORROGAÇÃO ATIVO cadastrado por
    //último (maior id) define o dataFim do contrato. Sem nenhum, o contrato volta ao dataFim que tinha
    //antes da primeira prorrogação (guardado em dataFimOriginal). Roda dentro da mesma transação de
    //qualquer mudança de aditivo, para o contrato nunca ficar com uma vigência que não bate com eles.
    //Contrato que não está ATIVO é deixado como está (a rescisão já gravou o fim real da locação).
    private async sincronizarVigenciaDoContrato(prisma: ClienteTransacional, idContrato: bigint) {
        const contrato = await prisma.contratolocacao.findUnique({
            where: { id: idContrato },
            select: { status: true, dataFim: true, dataFimOriginal: true },
        });

        if (!contrato || contrato.status !== 'ATIVO') return;

        const prorrogacaoVigente = await prisma.aditivocontrato.findFirst({
            where: { idContrato, status: 'ATIVO', prorrogacao: true },
            orderBy: { id: 'desc' },
            select: { dataFim: true },
        });

        if (prorrogacaoVigente) {
            await prisma.contratolocacao.update({
                where: { id: idContrato },
                data: {
                    dataFim: prorrogacaoVigente.dataFim,
                    dataFimOriginal: contrato.dataFimOriginal ?? contrato.dataFim,
                },
            });
            return;
        }

        if (contrato.dataFimOriginal) {
            await prisma.contratolocacao.update({
                where: { id: idContrato },
                data: { dataFim: contrato.dataFimOriginal, dataFimOriginal: null },
            });
        }
    }

    private async buscarContratoParaAditivo(idContrato: number) {
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(idContrato) },
            select: { status: true },
        });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${idContrato} não encontrado.`);
        }

        return contrato;
    }

    //Cadastrar e editar aditivo só vale em contrato ATIVO (mesma regra do upload do PDF do contrato);
    //apagar (lógico ou definitivo) é permitido em qualquer status.
    private exigirContratoAtivo(contrato: { status: string }) {
        if (contrato.status !== 'ATIVO') {
            throw new BadRequestException(`Aditivo negado. O contrato se encontra: ${contrato.status}`);
        }
    }

    private validarPeriodoDoAditivo(dataInicio: Date, dataFim: Date) {
        if (dataFim < dataInicio) {
            throw new BadRequestException('A data de fim do aditivo não pode ser anterior à data de início.');
        }
    }

    //Cadastra um aditivo (PDF + vigência) num contrato ATIVO. Só um aditivo marcado como prorrogação
    //altera o contrato (o dataFim dele passa a valer); os demais dados do contrato nunca mudam.
    async criarAditivo(idContrato: number, dados: CriarAditivoDto, arquivo: Express.Multer.File) {
        if (!arquivo) {
            throw new BadRequestException('Nenhum arquivo foi enviado na requisição.');
        }

        this.validarPeriodoDoAditivo(dados.dataInicio, dados.dataFim);

        const contrato = await this.buscarContratoParaAditivo(idContrato);
        this.exigirContratoAtivo(contrato);

        const aditivo = await this.prisma.$transaction(async (prisma) => {
            const criado = await prisma.aditivocontrato.create({
                data: {
                    idContrato: BigInt(idContrato),
                    dataInicio: dados.dataInicio,
                    dataFim: dados.dataFim,
                    prorrogacao: dados.prorrogacao === true,
                    arquivo: Buffer.from(arquivo.buffer),
                },
                omit: { arquivo: true }, // o front nunca precisa do PDF de volta aqui
            });

            await this.sincronizarVigenciaDoContrato(prisma, BigInt(idContrato));
            return criado;
        });

        return this.formatarAditivo(aditivo);
    }

    //Edita datas, marcação de prorrogação e/ou o PDF de um aditivo ATIVO de um contrato ATIVO. Só o
    //que for enviado muda; o PDF novo substitui o anterior.
    async atualizarAditivo(idContrato: number, idAditivo: number, dados: AtualizarAditivoDto, arquivo?: Express.Multer.File) {
        const contrato = await this.buscarContratoParaAditivo(idContrato);
        this.exigirContratoAtivo(contrato);

        const aditivoOriginal = await this.prisma.aditivocontrato.findFirst({
            where: { id: BigInt(idAditivo), idContrato: BigInt(idContrato), status: 'ATIVO' },
            select: { dataInicio: true, dataFim: true },
        });

        if (!aditivoOriginal) {
            throw new NotFoundException(`Aditivo ${idAditivo} não encontrado no contrato ${idContrato}.`);
        }

        this.validarPeriodoDoAditivo(
            dados.dataInicio ?? aditivoOriginal.dataInicio,
            dados.dataFim ?? aditivoOriginal.dataFim,
        );

        const aditivo = await this.prisma.$transaction(async (prisma) => {
            const atualizado = await prisma.aditivocontrato.update({
                where: { id: BigInt(idAditivo) },
                data: {
                    ...(dados.dataInicio !== undefined && { dataInicio: dados.dataInicio }),
                    ...(dados.dataFim !== undefined && { dataFim: dados.dataFim }),
                    ...(dados.prorrogacao !== undefined && { prorrogacao: dados.prorrogacao }),
                    //Só entra no update quando um arquivo novo é enviado — omitir a chave (em vez de
                    //atribuir undefined) evita apagar o PDF existente numa edição só de datas.
                    ...(arquivo && { arquivo: Buffer.from(arquivo.buffer) }),
                },
                omit: { arquivo: true },
            });

            await this.sincronizarVigenciaDoContrato(prisma, BigInt(idContrato));
            return atualizado;
        });

        return this.formatarAditivo(aditivo);
    }

    //Exclusão lógica ("Apagar", USER ou ADMIN): o aditivo some das listagens, mas a linha fica no banco.
    //Se era uma prorrogação, a vigência do contrato é recalculada sem ele.
    async inativarAditivo(idContrato: number, idAditivo: number) {
        await this.buscarAditivoDoContrato(idContrato, idAditivo);

        await this.prisma.$transaction(async (prisma) => {
            await prisma.aditivocontrato.update({
                where: { id: BigInt(idAditivo) },
                data: { status: 'INATIVO' },
            });

            await this.sincronizarVigenciaDoContrato(prisma, BigInt(idContrato));
        });

        return { message: 'Aditivo excluído com sucesso.' };
    }

    //Exclusão definitiva (só ADMIN, garantido no controller): apaga a linha de verdade.
    async removerAditivoDefinitivo(idContrato: number, idAditivo: number) {
        await this.buscarAditivoDoContrato(idContrato, idAditivo);

        await this.prisma.$transaction(async (prisma) => {
            await prisma.aditivocontrato.delete({ where: { id: BigInt(idAditivo) } });

            await this.sincronizarVigenciaDoContrato(prisma, BigInt(idContrato));
        });

        return { message: 'Aditivo removido definitivamente com sucesso.' };
    }

    private async buscarAditivoDoContrato(idContrato: number, idAditivo: number) {
        const aditivo = await this.prisma.aditivocontrato.findFirst({
            where: { id: BigInt(idAditivo), idContrato: BigInt(idContrato) },
            select: { id: true },
        });

        if (!aditivo) {
            throw new NotFoundException(`Aditivo ${idAditivo} não encontrado no contrato ${idContrato}.`);
        }

        return aditivo;
    }

    //Disponível em qualquer status do contrato e do aditivo (é documento histórico, como o PDF do contrato).
    async baixarArquivoAditivo(idContrato: number, idAditivo: number): Promise<Buffer> {
        const aditivo = await this.prisma.aditivocontrato.findFirst({
            where: { id: BigInt(idAditivo), idContrato: BigInt(idContrato) },
            select: { arquivo: true },
        });

        if (!aditivo) {
            throw new NotFoundException(`Aditivo ${idAditivo} não encontrado no contrato ${idContrato}.`);
        }

        return Buffer.from(aditivo.arquivo as any);
    }

    //Reativa um contrato apagado (só ADMIN, garantido no controller), devolvendo-o ao status que tinha
    //antes de ser apagado. Se era ATIVO, o imóvel precisa estar DISPONIVEL (nenhum outro contrato pode
    //ter ficado com ele nesse meio-tempo) e volta a ALUGADO; a vigência é recalculada a partir dos
    //aditivos. Contrato que era ENCERRADO volta ENCERRADO, sem mexer no imóvel.
    async reativar(id: number) {
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(id) },
            select: { status: true, idImovel: true, statusAnteriorInativacao: true, contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS },
        });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${id} não encontrado.`);
        }

        if (contrato.status !== 'INATIVO') {
            throw new BadRequestException(`Apenas contratos INATIVOS podem ser reativados. Status atual: ${contrato.status}`);
        }

        //Contrato apagado antes deste campo existir não tem status anterior: volta como ENCERRADO,
        //o único destino que não reocupa o imóvel por engano.
        const statusRestaurado = contrato.statusAnteriorInativacao ?? 'ENCERRADO';

        const contratoReativado = await this.prisma.$transaction(async (prisma) => {
            if (statusRestaurado === 'ATIVO') {
                const idsDosImoveis = this.idsDosImoveisDoContrato(contrato);
                const imoveis = await prisma.imovel.findMany({ where: { id: { in: idsDosImoveis } }, select: { id: true, status: true } });

                //Todos os imóveis do contrato precisam estar livres: um que foi alugado a outro nesse meio-tempo
                //impede a reativação (o contrato voltaria a cobrir um imóvel que já não é dele)
                for (const idImovel of idsDosImoveis) {
                    const imovel = imoveis.find((candidato) => candidato.id === idImovel);

                    if (!imovel || imovel.status !== 'DISPONIVEL') {
                        throw new BadRequestException(
                            `Não é possível reativar o contrato: o imóvel ${idImovel} se encontra ${imovel?.status ?? 'inexistente'} (precisa estar DISPONIVEL).`,
                        );
                    }
                }

                await prisma.imovel.updateMany({ where: { id: { in: idsDosImoveis } }, data: { status: 'ALUGADO' } });
            }

            const reativado = await prisma.contratolocacao.update({
                where: { id: BigInt(id) },
                data: { status: statusRestaurado, statusAnteriorInativacao: null },
                omit: { contratoDigitalizado: true },
            });

            if (statusRestaurado === 'ATIVO') {
                await this.sincronizarVigenciaDoContrato(prisma, BigInt(id));
            }

            return reativado;
        });

        return this.formatarContrato(contratoReativado);
    }

    //Exclusão lógica do contrato ("Apagar", USER ou ADMIN): status INATIVO, some das listagens. Se o
    //contrato estava ATIVO, o imóvel volta a DISPONIVEL (como na rescisão) — mas só se ainda estiver
    //ALUGADO, para nunca sobrescrever um imóvel que foi inativado ou vendido depois.
    async inativar(id: number) {
        const contrato = await this.prisma.contratolocacao.findUnique({
            where: { id: BigInt(id) },
            select: { status: true, idImovel: true, contratoimoveladicional: INCLUIR_IMOVEIS_ADICIONAIS },
        });

        if (!contrato) {
            throw new NotFoundException(`Contrato com ID ${id} não encontrado.`);
        }

        if (contrato.status === 'INATIVO') {
            return { message: 'Contrato já estava excluído.' };
        }

        await this.prisma.$transaction(async (prisma) => {
            await prisma.contratolocacao.update({
                where: { id: BigInt(id) },
                data: { status: 'INATIVO', statusAnteriorInativacao: contrato.status },
            });

            if (contrato.status === 'ATIVO') {
                await prisma.imovel.updateMany({
                    where: { id: { in: this.idsDosImoveisDoContrato(contrato) }, status: 'ALUGADO' },
                    data: { status: 'DISPONIVEL' },
                });
            }
        });

        return { message: 'Contrato excluído com sucesso.' };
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
