import { BadRequestException, Controller, Get, Headers, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RecibosGrupoLocadorService } from '../services/recibos-grupo-locador.service';
import { lerSelecaoDaConsulta } from '../calculo/itens-do-locador';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';

//Prestação de Contas (recibo do locador) de um GRUPO. Prefixo próprio sob "recibos/locador/grupo".
@ApiTags('Recibos (Locador) - Grupo')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recibos/locador/grupo')
export class RecibosGrupoLocadorController {
    constructor(private readonly recibosGrupoLocadorService: RecibosGrupoLocadorService) {}

    private lerFiltros(idGrupo?: string, idLocador?: string, competencia?: string) {
        const idGrupoNum = Number(idGrupo);
        const idLocadorNum = Number(idLocador);

        if (!idGrupo || Number.isNaN(idGrupoNum)) throw new BadRequestException('Informe um "idGrupo" válido.');
        if (!idLocador || Number.isNaN(idLocadorNum)) throw new BadRequestException('Informe um "idLocador" válido.');
        if (!competencia || !/^\d{4}-\d{2}-\d{2}$/.test(competencia)) {
            throw new BadRequestException('Informe uma "competencia" válida, no formato AAAA-MM-DD.');
        }

        const competenciaData = new Date(`${competencia}T00:00:00.000Z`);
        if (Number.isNaN(competenciaData.getTime())) throw new BadRequestException('Informe uma "competencia" válida, no formato AAAA-MM-DD.');

        return { idGrupoNum, idLocadorNum, competenciaData };
    }

    @Get('aluguel')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Prévia (JSON) da Prestação de Contas de um locador, num grupo, num mês (soma de todas as lojas)' })
    @ApiQuery({ name: 'idGrupo', required: true, type: Number })
    @ApiQuery({ name: 'idLocador', required: true, type: Number })
    @ApiQuery({ name: 'competencia', required: true, type: String, example: '2026-12-01' })
    montarRecibo(
        @Query('idGrupo') idGrupo: string,
        @Query('idLocador') idLocador: string,
        @Query('competencia') competencia: string,
        @Headers('authorization') authorization?: string,
        @Query('idsDespesas') idsDespesas?: string,
        @Query('incluirAluguel') incluirAluguel?: string,
        @Query('incluirComissao') incluirComissao?: string,
    ) {
        const { idGrupoNum, idLocadorNum, competenciaData } = this.lerFiltros(idGrupo, idLocador, competencia);
        return this.recibosGrupoLocadorService.montarRecibo(idGrupoNum, idLocadorNum, competenciaData, authorization, lerSelecaoDaConsulta({ idsDespesas, incluirAluguel, incluirComissao }));
    }

    @Get('aluguel/pdf')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Baixar a Prestação de Contas do grupo (locador) em PDF',
        description: 'Nome/documento de locador, locatário e administradora são resolvidos pelo FRONT e enviados só para exibição.',
    })
    async baixarPdf(
        @Query('idGrupo') idGrupo: string,
        @Query('idLocador') idLocador: string,
        @Query('competencia') competencia: string,
        @Query('nomeLocador') nomeLocador: string,
        @Query('documentoLocador') documentoLocador: string | undefined,
        @Query('nomeLocatario') nomeLocatario: string | undefined,
        @Query('documentoLocatario') documentoLocatario: string | undefined,
        @Query('nomeAdministradora') nomeAdministradora: string | undefined,
        @Query('documentoAdministradora') documentoAdministradora: string | undefined,
        @Res() res: Response,
        @Headers('authorization') authorization?: string,
        @Query('idsDespesas') idsDespesas?: string,
        @Query('incluirAluguel') incluirAluguel?: string,
        @Query('incluirComissao') incluirComissao?: string,
    ) {
        const { idGrupoNum, idLocadorNum, competenciaData } = this.lerFiltros(idGrupo, idLocador, competencia);
        if (!nomeLocador) throw new BadRequestException('Informe o "nomeLocador".');

        const { buffer, nomeArquivo } = await this.recibosGrupoLocadorService.gerarPdf(
            idGrupoNum,
            idLocadorNum,
            competenciaData,
            {
                locador: { nome: nomeLocador, documento: documentoLocador },
                locatario: nomeLocatario ? { nome: nomeLocatario, documento: documentoLocatario } : null,
                administradora: nomeAdministradora ? { nome: nomeAdministradora, documento: documentoAdministradora } : null,
            },
            authorization,
            lerSelecaoDaConsulta({ idsDespesas, incluirAluguel, incluirComissao }),
        );

        const nomeArquivoAscii = nomeArquivo.normalize('NFD').replace(/[̀-ͯ]/g, '');
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="${nomeArquivoAscii}"; filename*=UTF-8''${encodeURIComponent(nomeArquivo)}`,
        });
        res.send(buffer);
    }
}
