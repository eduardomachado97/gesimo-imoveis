import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { CriarGrupoDto } from '../dto/criar-grupo.dto';
import { AtualizarGrupoDto } from '../dto/atualizar-grupo.dto';
import { UnificarContratosGrupoDto } from '../dto/unificar-contratos-grupo.dto';
import { ContratosService } from '../../contratos/services/contratos.service';
import { agruparContratosSuspeitos } from '../calculo/agrupar-contratos-suspeitos';

//Imóvel inativado (exclusão lógica) some das telas; por isso nunca conta como membro visível do grupo
//e nunca é solto por uma edição que ele nem chegou a ver.
const IMOVEL_VISIVEL = { status: { not: 'INATIVO' as any } };

@Injectable()
export class GruposService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly contratosService: ContratosService,
    ) {}

    //Listagem enxuta para a tabela de imóveis: só os IDs dos membros, na ordem fixa de cadastro.
    async listar() {
        const grupos = await this.prisma.grupoimovel.findMany({
            orderBy: { nome: 'asc' },
            include: { imovel: { where: IMOVEL_VISIVEL, select: { id: true }, orderBy: { id: 'asc' } } },
        });

        return grupos.map(({ imovel, ...grupo }) => ({ ...grupo, idsImoveis: imovel.map((i) => i.id) }));
    }

    //Página do grupo: traz os dados completos dos imóveis (endereço, inscrições) para exibição.
    async buscarPorId(id: number) {
        const grupo = await this.prisma.grupoimovel.findUnique({
            where: { id },
            include: {
                imovel: {
                    where: IMOVEL_VISIVEL,
                    orderBy: { id: 'asc' },
                    include: { endereco: true, inscricaoiptu: true, inscricaobombeiro: true },
                },
            },
        });

        if (!grupo) {
            throw new NotFoundException(`Grupo com ID ${id} não encontrado.`);
        }

        const { imovel, ...dadosDoGrupo } = grupo;
        const contratosAtivos = await this.listarContratosAtivos(imovel.map((i) => i.id));

        return {
            ...dadosDoGrupo,
            imoveis: imovel.map(({ inscricaoiptu, inscricaobombeiro, ...resto }) => ({
                ...resto,
                inscricoesIPTU: inscricaoiptu.map((i) => i.numero),
                inscricoesBombeiro: inscricaobombeiro.map((i) => i.numero),
            })),
            contratosAtivos,
            contratosPossivelmenteDuplicados: await this.detalharContratosSuspeitos(contratosAtivos),
        };
    }

    //Conjuntos de contratos de uma loja só que parecem ser o MESMO contrato lançado em cada loja (mesmo locador e
    //locatário). Cada contrato vem com o que ficaria para trás se ele fosse o excluído (PDF, aditivos, co-locatários,
    //despesas já pagas), para o usuário escolher qual deles fica sabendo o que está abrindo mão.
    private async detalharContratosSuspeitos(contratosAtivos: Awaited<ReturnType<GruposService['listarContratosAtivos']>>) {
        const conjuntos = agruparContratosSuspeitos(contratosAtivos);
        if (conjuntos.length === 0) return [];

        const idsSuspeitos = conjuntos.flatMap((conjunto) => conjunto.map((contrato) => BigInt(contrato.id)));

        const [contagens, comPdf] = await Promise.all([
            this.prisma.contratolocacao.findMany({
                where: { id: { in: idsSuspeitos } },
                select: {
                    id: true,
                    _count: {
                        select: {
                            locatarioadicional: true,
                            aditivocontrato: { where: { status: 'ATIVO' } },
                            despesa: { where: { status: 'PAGA' } },
                        },
                    },
                },
            }),
            this.prisma.contratolocacao.findMany({ where: { id: { in: idsSuspeitos }, contratoDigitalizado: { not: null } }, select: { id: true } }),
        ]);

        const contagemPorContrato = new Map(contagens.map((contrato) => [contrato.id.toString(), contrato._count]));
        const idsComPdf = new Set(comPdf.map((contrato) => contrato.id.toString()));

        return conjuntos.map((conjunto) => ({
            idLocatario: conjunto[0].idLocatario,
            contratos: conjunto.map((contrato) => {
                const contagem = contagemPorContrato.get(contrato.id);

                return {
                    id: contrato.id,
                    nome: contrato.nome,
                    idImovel: contrato.idImovel,
                    valorAluguel: contrato.valorAluguel,
                    temPdf: idsComPdf.has(contrato.id),
                    locatariosAdicionais: contagem?.locatarioadicional ?? 0,
                    aditivosAtivos: contagem?.aditivocontrato ?? 0,
                    despesasPagas: contagem?.despesa ?? 0,
                };
            }),
        }));
    }

    //Unifica contratos duplicados de lojas DESTE grupo: o contrato escolhido passa a cobrir as lojas dos demais, que
    //são excluídos (ver ContratosService.unificarContratos). Só mexe em contratos cujas lojas pertencem ao grupo.
    async unificarContratos(id: number, dados: UnificarContratosGrupoDto) {
        await this.garantirQueExiste(id);

        const idContratoQueFica = Number(dados.idContratoQueFica);
        const idsContratosDuplicados = dados.idsContratosDuplicados.map(Number);

        const imoveisDoGrupo = await this.prisma.imovel.findMany({ where: { idGrupo: id, ...IMOVEL_VISIVEL }, select: { id: true } });
        const idsImoveisDoGrupo = new Set(imoveisDoGrupo.map((imovel) => imovel.id));

        const contratos = await this.prisma.contratolocacao.findMany({
            where: { id: { in: [idContratoQueFica, ...idsContratosDuplicados].map((idContrato) => BigInt(idContrato)) } },
            select: { id: true, idImovel: true },
        });

        const contratoDeFora = contratos.find((contrato) => !idsImoveisDoGrupo.has(contrato.idImovel));
        if (contratoDeFora) {
            throw new BadRequestException(`O contrato ${contratoDeFora.id} não é de um imóvel deste grupo.`);
        }

        await this.contratosService.unificarContratos(idContratoQueFica, idsContratosDuplicados);

        return this.buscarPorId(id);
    }

    //Contratos ATIVOS que cobrem os imóveis do grupo, cada contrato uma vez só (um contrato compartilhado
    //cobre vários imóveis). "idsImoveis" são todos os imóveis que ele cobre (inclusive os de fora do grupo,
    //se houver), para a tela mostrar "R$ 5.000 pelas lojas X e Y".
    private async listarContratosAtivos(idsImoveisDoGrupo: number[]) {
        if (idsImoveisDoGrupo.length === 0) return [];

        const contratos = await this.prisma.contratolocacao.findMany({
            where: {
                status: 'ATIVO',
                OR: [{ idImovel: { in: idsImoveisDoGrupo } }, { contratoimoveladicional: { some: { idImovel: { in: idsImoveisDoGrupo } } } }],
            },
            select: {
                id: true, nome: true, idImovel: true, idLocador: true, idLocatario: true, valorAluguel: true, dataFim: true, dataReajuste: true,
                contratoimoveladicional: { select: { idImovel: true }, orderBy: { id: 'asc' } },
            },
            orderBy: { id: 'asc' },
        });

        return contratos.map(({ contratoimoveladicional, ...contrato }) => ({
            ...contrato,
            id: contrato.id.toString(),
            idLocador: contrato.idLocador.toString(),
            idLocatario: contrato.idLocatario.toString(),
            valorAluguel: Number(contrato.valorAluguel),
            idsImoveis: [contrato.idImovel, ...contratoimoveladicional.map((vinculo) => vinculo.idImovel)],
        }));
    }

    async criar(dados: CriarGrupoDto) {
        const idsImoveis = dados.idsImoveis ?? [];
        await this.validarImoveis(idsImoveis, null);

        const grupo = await this.prisma.$transaction(async (tx) => {
            const novoGrupo = await tx.grupoimovel.create({ data: { nome: dados.nome.trim() } });

            if (idsImoveis.length > 0) {
                await tx.imovel.updateMany({ where: { id: { in: idsImoveis } }, data: { idGrupo: novoGrupo.id } });
            }

            return novoGrupo;
        });

        return this.buscarPorId(grupo.id);
    }

    async atualizar(id: number, dados: AtualizarGrupoDto) {
        await this.garantirQueExiste(id);

        if (dados.nome !== undefined && !dados.nome.trim()) {
            throw new BadRequestException('O nome do grupo não pode ficar vazio.');
        }

        if (dados.idsImoveis) {
            await this.validarImoveis(dados.idsImoveis, id);
        }

        //Imóveis que estão saindo e têm contrato ATIVO: o usuário precisa decidir o destino do contrato de
        //cada um (manter ou encerrar) antes de qualquer alteração — nunca se assume.
        const saindo = dados.idsImoveis ? await this.imoveisQueEstaoSaindo(id, dados.idsImoveis) : [];
        const saidasComContrato = await this.contratosDosImoveisQueSaem(saindo);
        const semDecisao = saidasComContrato.filter(({ idImovel }) => !dados.decisoesDeSaida?.[String(idImovel)]);
        if (semDecisao.length > 0) {
            throw new ConflictException({
                statusCode: 409,
                codigo: 'DECISAO_DE_CONTRATO_NECESSARIA',
                message: 'Há imóveis saindo do grupo com contrato ativo. Escolha, para cada um, manter o contrato ou encerrá-lo.',
                imoveis: semDecisao,
            });
        }

        await this.prisma.$transaction(async (tx) => {
            if (dados.nome !== undefined) {
                await tx.grupoimovel.update({ where: { id }, data: { nome: dados.nome.trim() } });
            }

            if (dados.idsImoveis) {
                //Solta só os imóveis visíveis que ficaram de fora da nova lista, depois prende os da lista.
                await tx.imovel.updateMany({
                    where: { idGrupo: id, ...IMOVEL_VISIVEL, id: { notIn: dados.idsImoveis } },
                    data: { idGrupo: null },
                });
                await tx.imovel.updateMany({ where: { id: { in: dados.idsImoveis } }, data: { idGrupo: id } });
            }
        });

        //Depois de o grupo ter mudado, aplica a decisão de cada imóvel que saiu. Se encerrar falhar, o imóvel
        //já está fora do grupo com o contrato ainda ativo: estado inofensivo e fácil de repetir.
        for (const { idImovel } of saidasComContrato) {
            if (dados.decisoesDeSaida?.[String(idImovel)] === 'ENCERRAR_CONTRATO') {
                await this.contratosService.encerrarContratoDoImovel(idImovel, dados.dataRescisao);
            }
        }

        return this.buscarPorId(id);
    }

    //IDs dos imóveis visíveis do grupo que ficaram de fora da nova lista
    private async imoveisQueEstaoSaindo(idGrupo: number, novosIds: number[]): Promise<number[]> {
        const atuais = await this.prisma.imovel.findMany({
            where: { idGrupo, ...IMOVEL_VISIVEL, id: { notIn: novosIds } },
            select: { id: true },
        });

        return atuais.map((imovel) => imovel.id);
    }

    //Para cada imóvel que sai, o contrato ATIVO que o cobre (se houver), com o que a tela precisa para perguntar
    private async contratosDosImoveisQueSaem(idsImoveis: number[]) {
        const resultado: { idImovel: number; idContrato: string; nomeContrato: string | null; compartilhado: boolean }[] = [];

        for (const idImovel of idsImoveis) {
            const contrato = await this.contratosService.buscarContratoAtivoDoImovel(idImovel);

            if (contrato) {
                resultado.push({
                    idImovel,
                    idContrato: contrato.id.toString(),
                    nomeContrato: contrato.nome,
                    compartilhado: contrato.contratoimoveladicional.length > 0,
                });
            }
        }

        return resultado;
    }

    //Rescinde, de uma vez, todos os contratos ATIVOS dos imóveis do grupo (um contrato compartilhado é
    //encerrado inteiro, uma vez só) e deixa os imóveis dele disponíveis.
    async encerrarTodosOsContratos(id: number, dataRescisao?: Date) {
        await this.garantirQueExiste(id);

        const membros = await this.prisma.imovel.findMany({ where: { idGrupo: id, ...IMOVEL_VISIVEL }, select: { id: true } });

        return this.encerrarContratosDosImoveis(membros.map((imovel) => imovel.id), dataRescisao);
    }

    private async encerrarContratosDosImoveis(idsImoveis: number[], dataRescisao?: Date) {
        const idsDosContratos = new Set<string>();

        for (const idImovel of idsImoveis) {
            const contrato = await this.contratosService.buscarContratoAtivoDoImovel(idImovel);
            if (contrato) idsDosContratos.add(contrato.id.toString());
        }

        for (const idContrato of idsDosContratos) {
            await this.contratosService.rescindir(Number(idContrato), dataRescisao);
        }

        return { contratosEncerrados: idsDosContratos.size };
    }

    //Exclusão definitiva do GRUPO apenas: os imóveis continuam existindo (a FK é ON DELETE SET NULL).
    //Com "encerrarContratos", os contratos ativos dos imóveis do grupo também são rescindidos (e os imóveis
    //ficam disponíveis); sem ele, os contratos seguem como estão, só deixam de estar agrupados.
    async excluir(id: number, opcoes: { encerrarContratos?: boolean; dataRescisao?: Date } = {}) {
        await this.garantirQueExiste(id);

        const membros = opcoes.encerrarContratos
            ? await this.prisma.imovel.findMany({ where: { idGrupo: id, ...IMOVEL_VISIVEL }, select: { id: true } })
            : [];

        await this.prisma.grupoimovel.delete({ where: { id } });

        if (opcoes.encerrarContratos) {
            await this.encerrarContratosDosImoveis(membros.map((imovel) => imovel.id), opcoes.dataRescisao);
        }
    }

    private async garantirQueExiste(id: number) {
        const grupo = await this.prisma.grupoimovel.findUnique({ where: { id }, select: { id: true } });

        if (!grupo) {
            throw new NotFoundException(`Grupo com ID ${id} não encontrado.`);
        }
    }

    //Cada imóvel precisa existir, estar ativo e não pertencer a OUTRO grupo (um imóvel só pode estar
    //em um grupo). "idGrupoAtual" é o grupo em edição: nele o imóvel pode permanecer.
    private async validarImoveis(idsImoveis: number[], idGrupoAtual: number | null) {
        if (idsImoveis.length === 0) return;

        const imoveis = await this.prisma.imovel.findMany({
            where: { id: { in: idsImoveis } },
            select: { id: true, status: true, idGrupo: true, grupo: { select: { nome: true } } },
        });

        for (const idImovel of idsImoveis) {
            const imovel = imoveis.find((candidato) => candidato.id === idImovel);

            if (!imovel || imovel.status === 'INATIVO') {
                throw new BadRequestException(`O imóvel ${idImovel} não existe ou está inativo.`);
            }

            if (imovel.idGrupo !== null && imovel.idGrupo !== idGrupoAtual) {
                throw new BadRequestException(
                    `O imóvel ${idImovel} já pertence ao grupo "${imovel.grupo?.nome}". Um imóvel só pode estar em um grupo.`,
                );
            }
        }
    }
}
