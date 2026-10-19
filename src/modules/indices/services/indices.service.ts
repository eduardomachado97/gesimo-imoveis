import { BadGatewayException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../../../database/prisma.service';
import { CriarIndiceDto, OrigemIndice, TipoIndice } from '../dto/criar-indice.dto';
import { AtualizarIndiceDto } from '../dto/atualizar-indice.dto';
import { calcularAcumulado12Meses } from '../calculo/calcular-acumulado';
import { paraDataUtc, paraIso } from '../../irrf/calculo/datas';

//Código da série no SGS (Sistema Gerenciador de Séries Temporais) do Banco Central — API pública, sem
//autenticação: https://api.bcb.gov.br/dados/serie/bcdata.sgs.{codigo}/dados/ultimos/13?formato=json
const CODIGO_SERIE_BCB: Record<TipoIndice, number> = {
    [TipoIndice.IGPM]: 189,
    [TipoIndice.IPCA]: 433,
};

interface RegistroMensalBcb {
    data: string; // "dd/mm/aaaa"
    valor: string; // variação percentual do mês, ex.: "0.52"
}

@Injectable()
export class IndicesService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly httpService: HttpService,
    ) {}

    //Decimal sai como number, data como AAAA-MM-DD — mesmo padrão de formatarDespesa/IrrfService.formatar
    private formatar(indice: any) {
        return {
            id: indice.id,
            tipo: indice.tipo,
            dataReferencia: paraIso(indice.dataReferencia),
            valorAcumulado12Meses: Number(indice.valorAcumulado12Meses),
            origem: indice.origem,
            criadoEm: indice.criadoEm,
            atualizadoEm: indice.atualizadoEm,
        };
    }

    async listar(tipo?: TipoIndice) {
        const indices = await this.prisma.indiceeconomico.findMany({
            where: tipo ? { tipo } : {},
            orderBy: { dataReferencia: 'desc' },
        });

        return indices.map((indice) => this.formatar(indice));
    }

    async buscarPorId(id: number) {
        const indice = await this.prisma.indiceeconomico.findUnique({ where: { id } });

        if (!indice) {
            throw new NotFoundException(`Índice econômico com ID ${id} não encontrado.`);
        }

        return this.formatar(indice);
    }

    //Usado tanto na tela de consulta quanto ao sugerir o reajuste de contrato — null (não erro) quando
    //ainda não há nenhum índice salvo daquele tipo, para o chamador decidir o que oferecer ao usuário.
    async buscarUltimo(tipo: TipoIndice) {
        const indice = await this.prisma.indiceeconomico.findFirst({
            where: { tipo },
            orderBy: { dataReferencia: 'desc' },
        });

        return indice ? this.formatar(indice) : null;
    }

    async criar(dados: CriarIndiceDto) {
        try {
            const criado = await this.prisma.indiceeconomico.create({
                data: {
                    tipo: dados.tipo,
                    dataReferencia: paraDataUtc(dados.dataReferencia),
                    valorAcumulado12Meses: dados.valorAcumulado12Meses,
                    origem: dados.origem ?? OrigemIndice.MANUAL,
                },
            });

            return this.formatar(criado);
        } catch (erro) {
            this.traduzirConflito(erro, dados.tipo, dados.dataReferencia);
            throw erro;
        }
    }

    async atualizar(id: number, dados: AtualizarIndiceDto) {
        await this.buscarPorId(id);

        const atualizado = await this.prisma.indiceeconomico.update({
            where: { id },
            data: {
                dataReferencia: paraDataUtc(dados.dataReferencia),
                valorAcumulado12Meses: dados.valorAcumulado12Meses,
                ...(dados.origem && { origem: dados.origem }),
            },
        });

        return this.formatar(atualizado);
    }

    async remover(id: number) {
        await this.buscarPorId(id);

        await this.prisma.indiceeconomico.delete({ where: { id } });

        return { message: 'Índice econômico removido com sucesso.' };
    }

    //Busca o valor mais recente na API pública do Banco Central e já compõe o acumulado de 12 meses —
    //NÃO persiste nada: devolve para quem está aplicando o reajuste (ou cadastrando pela tela de
    //gerenciamento) revisar antes de confirmar, mesmo princípio já seguido no módulo de IRRF.
    async buscarValorExterno(tipo: TipoIndice) {
        const codigoSerie = CODIGO_SERIE_BCB[tipo];

        let registros: RegistroMensalBcb[];
        try {
            const resposta = await firstValueFrom(
                this.httpService.get<RegistroMensalBcb[]>(
                    `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${codigoSerie}/dados/ultimos/13?formato=json`,
                ),
            );
            registros = resposta.data;
        } catch {
            throw new BadGatewayException(
                `Não foi possível buscar o ${tipo} na API do Banco Central agora. Cadastre o valor manualmente.`,
            );
        }

        if (!Array.isArray(registros) || registros.length < 12) {
            throw new BadGatewayException(
                `A API do Banco Central devolveu dados insuficientes para compor o acumulado de 12 meses do ${tipo}.`,
            );
        }

        //Os 12 meses mais recentes, do mais antigo para o mais novo (ordem exigida por calcularAcumulado12Meses)
        const ultimosDozeMeses = registros.slice(-12);
        const valoresMensais = ultimosDozeMeses.map((registro) => Number(registro.valor));
        const valorAcumulado12Meses = calcularAcumulado12Meses(valoresMensais);

        //A competência de referência do acumulado é o mês mais recente usado no cálculo
        const [dia, mes, ano] = ultimosDozeMeses[ultimosDozeMeses.length - 1].data.split('/');
        const dataReferencia = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));

        return {
            tipo,
            dataReferencia: paraIso(dataReferencia),
            valorAcumulado12Meses,
            origem: OrigemIndice.API_BCB,
        };
    }

    //Corrida entre dois cadastros do mesmo (tipo, dataReferencia): o índice único do banco vira um 409 amigável
    private traduzirConflito(erro: unknown, tipo: TipoIndice, dataReferencia: Date) {
        if ((erro as { code?: string })?.code === 'P2002') {
            throw new ConflictException(
                `Já existe um índice ${tipo} cadastrado para a competência ${paraIso(paraDataUtc(dataReferencia))}.`,
            );
        }
    }
}
