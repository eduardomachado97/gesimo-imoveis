import { BadRequestException, Controller, Get, Headers, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RecibosLocadorService } from '../services/recibos-locador.service';
import { lerSelecaoDaConsulta } from '../calculo/itens-do-locador';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';

//Recibo de Aluguel endereçado ao LOCADOR — ver RecibosLocatarioController para o endereçado ao
//locatário. Rotas sob "recibos/locador" (em vez de só "recibos") para desambiguar os dois na hora de
//consultar o Swagger ou dar manutenção no gateway/front.
@ApiTags('Recibos (Locador)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recibos/locador')
export class RecibosLocadorController {
    constructor(private readonly recibosLocadorService: RecibosLocadorService) {}

    //Lê e valida os 3 parâmetros obrigatórios, usados tanto na prévia (JSON) quanto no PDF.
    private lerFiltros(idImovel?: string, idLocador?: string, competencia?: string) {
        const idImovelNum = Number(idImovel);
        const idLocadorNum = Number(idLocador);

        if (!idImovel || Number.isNaN(idImovelNum)) throw new BadRequestException('Informe um "idImovel" válido.');
        if (!idLocador || Number.isNaN(idLocadorNum)) throw new BadRequestException('Informe um "idLocador" válido.');
        if (!competencia || !/^\d{4}-\d{2}-\d{2}$/.test(competencia)) {
            throw new BadRequestException('Informe uma "competencia" válida, no formato AAAA-MM-DD.');
        }

        const competenciaData = new Date(`${competencia}T00:00:00.000Z`);
        if (Number.isNaN(competenciaData.getTime())) throw new BadRequestException('Informe uma "competencia" válida, no formato AAAA-MM-DD.');

        return { idImovelNum, idLocadorNum, competenciaData };
    }

    @Get('aluguel')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Prévia (JSON) do Recibo de Aluguel de um locador, num imóvel, num mês' })
    @ApiQuery({ name: 'idImovel', required: true, type: Number })
    @ApiQuery({ name: 'idLocador', required: true, type: Number })
    @ApiQuery({ name: 'competencia', required: true, type: String, example: '2026-07-01' })
    async montarRecibo(
        @Query('idImovel') idImovel: string,
        @Query('idLocador') idLocador: string,
        @Query('competencia') competencia: string,
        @Headers('authorization') authorization?: string,
        @Query('idsDespesas') idsDespesas?: string,
        @Query('incluirAluguel') incluirAluguel?: string,
        @Query('incluirComissao') incluirComissao?: string,
    ) {
        const { idImovelNum, idLocadorNum, competenciaData } = this.lerFiltros(idImovel, idLocador, competencia);
        return await this.recibosLocadorService.montarRecibo(idImovelNum, idLocadorNum, competenciaData, authorization, lerSelecaoDaConsulta({ idsDespesas, incluirAluguel, incluirComissao }));
    }

    @Get('aluguel/pdf')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Baixar o Recibo de Aluguel (locador) em PDF',
        description:
            'Nome/documento de locador, locatário e administradora são resolvidos pelo FRONT (vêm de outros microsserviços) e enviados aqui só para exibição/impressão — igual à Memória de Cálculo e ao Informe de Rendimentos.',
    })
    @ApiQuery({ name: 'idImovel', required: true, type: Number })
    @ApiQuery({ name: 'idLocador', required: true, type: Number })
    @ApiQuery({ name: 'competencia', required: true, type: String, example: '2026-07-01' })
    @ApiQuery({ name: 'nomeLocador', required: true, type: String })
    @ApiQuery({ name: 'documentoLocador', required: false, type: String })
    @ApiQuery({ name: 'nomeLocatario', required: false, type: String })
    @ApiQuery({ name: 'documentoLocatario', required: false, type: String })
    @ApiQuery({ name: 'nomeAdministradora', required: false, type: String })
    @ApiQuery({ name: 'documentoAdministradora', required: false, type: String })
    async baixarPdf(
        @Query('idImovel') idImovel: string,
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
        const { idImovelNum, idLocadorNum, competenciaData } = this.lerFiltros(idImovel, idLocador, competencia);
        if (!nomeLocador) throw new BadRequestException('Informe o "nomeLocador".');

        const { buffer, nomeArquivo } = await this.recibosLocadorService.gerarPdf(
            idImovelNum,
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

        //Mesma estratégia de nome de arquivo com acento da Memória de Cálculo (RFC 5987): "filename"
        //plain vira um fallback ASCII, "filename*" carrega o nome real em UTF-8.
        const nomeArquivoAscii = nomeArquivo.normalize('NFD').replace(/[̀-ͯ]/g, '');
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="${nomeArquivoAscii}"; filename*=UTF-8''${encodeURIComponent(nomeArquivo)}`,
        });
        res.send(buffer);
    }
}
