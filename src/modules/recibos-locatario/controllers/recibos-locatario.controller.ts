import { BadRequestException, Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RecibosLocatarioService } from '../services/recibos-locatario.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';

//Recibo de Aluguel endereçado ao LOCATÁRIO — ver RecibosLocadorController para o endereçado ao
//locador. Rotas sob "recibos/locatario" (em vez de só "recibos") para desambiguar os dois na hora de
//consultar o Swagger ou dar manutenção no gateway/front.
@ApiTags('Recibos (Locatário)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recibos/locatario')
export class RecibosLocatarioController {
    constructor(private readonly recibosLocatarioService: RecibosLocatarioService) {}

    //Lê e valida os 3 parâmetros obrigatórios, usados tanto na prévia (JSON) quanto no PDF.
    private lerFiltros(idImovel?: string, idLocatario?: string, competencia?: string) {
        const idImovelNum = Number(idImovel);
        const idLocatarioNum = Number(idLocatario);

        if (!idImovel || Number.isNaN(idImovelNum)) throw new BadRequestException('Informe um "idImovel" válido.');
        if (!idLocatario || Number.isNaN(idLocatarioNum)) throw new BadRequestException('Informe um "idLocatario" válido.');
        if (!competencia || !/^\d{4}-\d{2}-\d{2}$/.test(competencia)) {
            throw new BadRequestException('Informe uma "competencia" válida, no formato AAAA-MM-DD.');
        }

        const competenciaData = new Date(`${competencia}T00:00:00.000Z`);
        if (Number.isNaN(competenciaData.getTime())) throw new BadRequestException('Informe uma "competencia" válida, no formato AAAA-MM-DD.');

        return { idImovelNum, idLocatarioNum, competenciaData };
    }

    @Get('aluguel')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Prévia (JSON) do Recibo de Aluguel de um locatário, num imóvel, num mês' })
    @ApiQuery({ name: 'idImovel', required: true, type: Number })
    @ApiQuery({ name: 'idLocatario', required: true, type: Number })
    @ApiQuery({ name: 'competencia', required: true, type: String, example: '2026-07-01' })
    async montarRecibo(
        @Query('idImovel') idImovel: string,
        @Query('idLocatario') idLocatario: string,
        @Query('competencia') competencia: string,
    ) {
        const { idImovelNum, idLocatarioNum, competenciaData } = this.lerFiltros(idImovel, idLocatario, competencia);
        return await this.recibosLocatarioService.montarRecibo(idImovelNum, idLocatarioNum, competenciaData);
    }

    @Get('aluguel/pdf')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Baixar o Recibo de Aluguel (locatário) em PDF',
        description:
            'Nome/documento do locatário e dos locadores (proprietários do imóvel) são resolvidos pelo FRONT ' +
            '(vêm de api-microservico-locatario / api-locador) e enviados aqui só para exibição/impressão — ' +
            'igual ao recibo do locador. "locadoresJson" é um array JSON de {idLocador, nome, documento?}.',
    })
    @ApiQuery({ name: 'idImovel', required: true, type: Number })
    @ApiQuery({ name: 'idLocatario', required: true, type: Number })
    @ApiQuery({ name: 'competencia', required: true, type: String, example: '2026-07-01' })
    @ApiQuery({ name: 'nomeLocatario', required: true, type: String })
    @ApiQuery({ name: 'documentoLocatario', required: false, type: String })
    @ApiQuery({ name: 'locadoresJson', required: false, type: String, example: '[{"idLocador":10,"nome":"Maria da Silva","documento":"123.456.789-00"}]' })
    async baixarPdf(
        @Query('idImovel') idImovel: string,
        @Query('idLocatario') idLocatario: string,
        @Query('competencia') competencia: string,
        @Query('nomeLocatario') nomeLocatario: string,
        @Query('documentoLocatario') documentoLocatario: string | undefined,
        @Query('locadoresJson') locadoresJson: string | undefined,
        @Res() res: Response,
    ) {
        const { idImovelNum, idLocatarioNum, competenciaData } = this.lerFiltros(idImovel, idLocatario, competencia);
        if (!nomeLocatario) throw new BadRequestException('Informe o "nomeLocatario".');

        let locadores: { idLocador: number; nome: string; documento?: string | null }[] = [];
        if (locadoresJson) {
            try {
                locadores = JSON.parse(locadoresJson);
            } catch {
                throw new BadRequestException('"locadoresJson" não é um JSON válido.');
            }
        }

        const { buffer, nomeArquivo } = await this.recibosLocatarioService.gerarPdf(
            idImovelNum,
            idLocatarioNum,
            competenciaData,
            { locatario: { nome: nomeLocatario, documento: documentoLocatario }, locadores },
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
