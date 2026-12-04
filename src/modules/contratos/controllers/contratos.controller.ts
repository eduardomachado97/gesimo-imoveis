import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards, UploadedFile, UseInterceptors, Res } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ContratosService } from '../services/contratos.service';
import { CriarContratoDto } from '../dto/criar-contrato.dto';
import { AtualizarContratoDto } from '../dto/atualizar-contrato.dto';
import { AplicarReajusteDto } from '../dto/aplicar-reajuste.dto';
import { RenomearContratoDto } from '../dto/renomear-contrato.dto';
import { RescindirContratoDto } from '../dto/rescindir-contrato.dto';
import { AdicionarLocatarioDto } from '../dto/adicionar-locatario.dto';
import { AdicionarImovelDto } from '../dto/adicionar-imovel.dto';
import { CriarAditivoDto } from '../dto/criar-aditivo.dto';
import { AtualizarAditivoDto } from '../dto/atualizar-aditivo.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';

@ApiTags('Contratos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('contratos')

export class ContratosController{
    constructor(private readonly contratosService: ContratosService) {}

    @Post()
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Criar um novo contrato de locação'})
    @ApiResponse({status: 201, description: 'Contrato criado e imóvel atualizado para ALUGADO'})
    @ApiResponse({status: 400, description: 'O imóvel selecionado não está disponível para locação'})
    @ApiResponse({status: 404, description: 'O ID do imóvel não existe no catálogo'})
    async criarContrato(@Body() criarContratoDto: CriarContratoDto) {
        return await this.contratosService.criar(criarContratoDto);
    }

    @Get()
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Listar os contratos da imobiliária', description: 'Aceita filtros opcionais por imóvel, locatário e locador.'})
    @ApiQuery({name: 'idImovel', required: false, type: Number})
    @ApiQuery({name: 'idLocatario', required: false, type: Number})
    @ApiQuery({name: 'idLocador', required: false, type: Number})
    @ApiQuery({name: 'status', required: false, description: 'Use INATIVO para listar os contratos apagados (padrão: oculta-os)'})
    async listarContratos(
        @Query('idImovel', new ParseIntPipe({optional: true})) idImovel?: number,
        @Query('idLocatario', new ParseIntPipe({optional: true})) idLocatario?: number,
        @Query('idLocador', new ParseIntPipe({optional: true})) idLocador?: number,
        @Query('status') status?: string,
    ){
        return await this.contratosService.listarTodos({idImovel, idLocatario, idLocador, status});
    }

    @Get(':id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Buscar detalhes de um contrato por ID'})
    async buscarUmContrato(@Param('id', ParseIntPipe) id: number){
        return await this.contratosService.buscarPorId(id)
    }

    @Post(':id/locatarios')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Vincular mais um locatário (co-locatário) a um contrato ATIVO'})
    async adicionarLocatario(@Param('id', ParseIntPipe) id: number, @Body() dto: AdicionarLocatarioDto) {
        return await this.contratosService.adicionarLocatario(id, dto.idLocatario);
    }

    @Delete(':id/locatarios/:idLocatario')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Desvincular um co-locatário do contrato (o locatário principal não pode ser removido por aqui)'})
    async removerLocatarioAdicional(
        @Param('id', ParseIntPipe) id: number,
        @Param('idLocatario', ParseIntPipe) idLocatario: number,
    ) {
        return await this.contratosService.removerLocatarioAdicional(id, idLocatario);
    }

    @Post(':id/imoveis')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Incluir mais um imóvel num contrato ATIVO (contrato compartilhado). O imóvel precisa estar DISPONÍVEL'})
    async adicionarImovel(@Param('id', ParseIntPipe) id: number, @Body() dto: AdicionarImovelDto) {
        return await this.contratosService.adicionarImovel(id, dto.idImovel);
    }

    @Delete(':id/imoveis/:idImovel')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Tirar um imóvel de um contrato compartilhado (ele fica DISPONÍVEL e o contrato segue para os demais)'})
    async removerImovel(
        @Param('id', ParseIntPipe) id: number,
        @Param('idImovel', ParseIntPipe) idImovel: number,
    ) {
        return await this.contratosService.removerImovel(id, idImovel);
    }

    @Patch(':id/arquivo')
    @Roles('USER', 'ADMIN')
    @UseInterceptors(FileInterceptor('file')) //Esse comando diz para o NestJS procurar um arquivo no campo 'file'
    @ApiOperation({summary: 'Fazer upload do PDF digitalizado do contrato'})
    @ApiConsumes('multipart/form-data') //Altera o swagger para mostrar um botão de upload de arquivo
    @ApiBody({
        schema: {
            type: 'object',
            properties: {
                file: {
                    type: 'string',
                    format: 'binary',
                    description: 'Arquivo PDF digitalizado'
                },
            },
        },
    })
    @ApiResponse({status: 200, description: 'Arquivo salvo com sucesso no banco de dados'})
    async uploadContrato(
        @Param('id', ParseIntPipe) id: number,
        @UploadedFile() file: Express.Multer.File
    ) {
        return await this.contratosService.uploadDocumento(id, file);
    }

    @Post(':id/aditivos')
    @Roles('USER', 'ADMIN')
    @UseInterceptors(FileInterceptor('file'))
    @ApiOperation({ summary: 'Cadastrar um aditivo (PDF + vigência) num contrato ATIVO' })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            required: ['file', 'dataInicio', 'dataFim'],
            properties: {
                file: { type: 'string', format: 'binary', description: 'PDF do aditivo' },
                dataInicio: { type: 'string', format: 'date' },
                dataFim: { type: 'string', format: 'date' },
            },
        },
    })
    @ApiResponse({ status: 201, description: 'Aditivo cadastrado (sem o PDF na resposta)' })
    @ApiResponse({ status: 400, description: 'Sem arquivo, datas incoerentes ou contrato não ATIVO' })
    async criarAditivo(
        @Param('id', ParseIntPipe) id: number,
        @Body() criarAditivoDto: CriarAditivoDto,
        @UploadedFile() file: Express.Multer.File,
    ) {
        return await this.contratosService.criarAditivo(id, criarAditivoDto, file);
    }

    @Patch(':id/aditivos/:idAditivo')
    @Roles('USER', 'ADMIN')
    @UseInterceptors(FileInterceptor('file'))
    @ApiOperation({ summary: 'Editar um aditivo (datas, prorrogação e/ou substituir o PDF)' })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            properties: {
                file: { type: 'string', format: 'binary', description: 'PDF novo (opcional; substitui o anterior)' },
                dataInicio: { type: 'string', format: 'date' },
                dataFim: { type: 'string', format: 'date' },
                prorrogacao: { type: 'boolean' },
            },
        },
    })
    async atualizarAditivo(
        @Param('id', ParseIntPipe) id: number,
        @Param('idAditivo', ParseIntPipe) idAditivo: number,
        @Body() atualizarAditivoDto: AtualizarAditivoDto,
        @UploadedFile() file?: Express.Multer.File,
    ) {
        return await this.contratosService.atualizarAditivo(id, idAditivo, atualizarAditivoDto, file);
    }

    @Delete(':id/aditivos/:idAditivo')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Excluir um aditivo (exclusão lógica)' })
    async inativarAditivo(
        @Param('id', ParseIntPipe) id: number,
        @Param('idAditivo', ParseIntPipe) idAditivo: number,
    ) {
        return await this.contratosService.inativarAditivo(id, idAditivo);
    }

    @Delete(':id/aditivos/:idAditivo/hard')
    @Roles('ADMIN')
    @ApiOperation({ summary: 'Excluir definitivamente um aditivo' })
    async removerAditivoDefinitivo(
        @Param('id', ParseIntPipe) id: number,
        @Param('idAditivo', ParseIntPipe) idAditivo: number,
    ) {
        return await this.contratosService.removerAditivoDefinitivo(id, idAditivo);
    }

    @Get(':id/aditivos/:idAditivo/arquivo')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Baixar o PDF de um aditivo do contrato' })
    @ApiResponse({ status: 404, description: 'Aditivo não encontrado neste contrato.' })
    async baixarArquivoAditivo(
        @Param('id', ParseIntPipe) id: number,
        @Param('idAditivo', ParseIntPipe) idAditivo: number,
        @Res() res: Response,
    ) {
        const buffer = await this.contratosService.baixarArquivoAditivo(id, idAditivo);

        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="aditivo-${idAditivo}.pdf"`,
        });
        res.send(buffer);
    }

    @Get(':id/arquivo')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Baixar o PDF digitalizado do contrato' })
    @ApiResponse({ status: 200, description: 'Download do PDF iniciado.' })
    @ApiResponse({ status: 404, description: 'Contrato sem arquivo anexado.' })
    async baixarArquivo(
        @Param('id', ParseIntPipe) id: number,
        @Res() res: Response, //Interceptamos a resposta nativa para forçar o download
    ) {
        const buffer = await this.contratosService.baixarArquivo(id);

        //O upload só aceita PDF (ver accept=".pdf" no front) — diferente do comprovante de despesa,
        //que também aceita imagem, então não há necessidade de detectar o tipo pelos bytes aqui.
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="contrato-${id}.pdf"`,
        });

        res.send(buffer);
    }

    @Patch(':id/dados')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Atualizar dados financeiros, data ou inquilinos de um contrato ativo'})
    @ApiResponse({status: 200, description: 'Dados do contrato atualizados com sucesso.'})
    async atualizarDadosContrato(
        @Param('id', ParseIntPipe) id: number,
        @Body() atualizarContratoDto: AtualizarContratoDto
    ) {
        return await this.contratosService.atualizarDados(id, atualizarContratoDto)
    }

    @Patch(':id/nome')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Renomear um contrato', description: 'Disponível em qualquer status — é só um rótulo de identificação, não um termo financeiro do contrato.'})
    @ApiResponse({status: 200, description: 'Contrato renomeado com sucesso.'})
    async renomearContrato(
        @Param('id', ParseIntPipe) id: number,
        @Body() renomearContratoDto: RenomearContratoDto,
    ) {
        return await this.contratosService.renomear(id, renomearContratoDto);
    }

    @Patch(':id/rescisao')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Rescindir/Encerrar um contrato de locação ativo',
        description: 'A data informada (ou a atual, se omitida) vira a nova dataFim do contrato — reflete quando a locação terminou de fato, não a data originalmente prevista.',
    })
    @ApiBody({ type: RescindirContratoDto, required: false })
    @ApiResponse({status: 200, description: 'Contrato encerrado e imóvel liberado com o status DISPONIVEL'})
    async rescindirContrato(
        @Param('id', ParseIntPipe) id: number,
        @Body() rescindirContratoDto: RescindirContratoDto,
    ){
        return await this.contratosService.rescindir(id, rescindirContratoDto?.dataRescisao);
    }

    @Patch(':id/reajuste')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Aplicar um reajuste anual ao contrato', description: 'Grava o histórico e atualiza o valorAluguel vigente e a próxima data de reajuste (avança 1 ano). Informe "percentual" ou "valorNovo".'})
    @ApiResponse({status: 200, description: 'Reajuste aplicado; devolve o registro histórico e o contrato atualizado.'})
    @ApiResponse({status: 400, description: 'Contrato não está ATIVO, ou nenhum de percentual/valorNovo foi informado'})
    async aplicarReajuste(
        @Param('id', ParseIntPipe) id: number,
        @Body() aplicarReajusteDto: AplicarReajusteDto,
    ) {
        return await this.contratosService.aplicarReajuste(id, aplicarReajusteDto);
    }

    @Get(':id/reajustes')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Listar o histórico de reajustes de um contrato', description: 'Do mais recente para o mais antigo.'})
    async listarReajustes(@Param('id', ParseIntPipe) id: number) {
        return await this.contratosService.listarReajustes(id);
    }

    @Delete(':id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Excluir um contrato (exclusão lógica: status INATIVO, libera o imóvel)'})
    async inativarContrato(@Param('id', ParseIntPipe) id: number){
        return await this.contratosService.inativar(id);
    }

    @Patch(':id/reativar')
    @Roles('ADMIN')
    @ApiOperation({summary: 'Reativar um contrato apagado, devolvendo-o ao status anterior (ADMIN)'})
    @ApiResponse({status: 400, description: 'Contrato não está INATIVO, ou o imóvel não está DISPONIVEL'})
    async reativarContrato(@Param('id', ParseIntPipe) id: number){
        return await this.contratosService.reativar(id);
    }

    @Delete(':id/hard')
    @Roles('ADMIN')
    @ApiOperation({summary: 'Excluir definitivamente um contrato do sistema'})
    async removerContratoDefinitivo(@Param('id', ParseIntPipe) id: number){
        return await this.contratosService.removerDefinitivo(id);
    }
}