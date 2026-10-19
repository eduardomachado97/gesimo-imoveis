import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IndicesService } from '../services/indices.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CriarIndiceDto, TipoIndice } from '../dto/criar-indice.dto';
import { AtualizarIndiceDto } from '../dto/atualizar-indice.dto';

@ApiTags('Índices Econômicos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('indices')
export class IndicesController {
    constructor(private readonly indicesService: IndicesService) {}

    private validarTipo(tipo: string): TipoIndice {
        if (tipo !== TipoIndice.IGPM && tipo !== TipoIndice.IPCA) {
            throw new BadRequestException(`Tipo de índice inválido: "${tipo}". Use IGPM ou IPCA.`);
        }

        return tipo;
    }

    @Get()
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Listar os índices econômicos cadastrados', description: 'Do mais recente para o mais antigo; filtra por tipo se informado.' })
    @ApiQuery({ name: 'tipo', required: false, enum: TipoIndice })
    async listar(@Query('tipo') tipo?: string) {
        return await this.indicesService.listar(tipo ? this.validarTipo(tipo) : undefined);
    }

    //Declaradas antes de ':id' por clareza — não há colisão real (segmentos diferentes: ':tipo/ultimo'
    //e ':tipo/externo' têm dois segmentos, ':id' só um)
    @Get(':tipo/ultimo')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Buscar o último índice salvo (IGPM ou IPCA)',
        description: 'Usado na consulta e ao sugerir o reajuste de contrato. Devolve null se nenhum tiver sido cadastrado ainda.',
    })
    @ApiParam({ name: 'tipo', enum: TipoIndice })
    async buscarUltimo(@Param('tipo') tipo: string) {
        return await this.indicesService.buscarUltimo(this.validarTipo(tipo));
    }

    @Get(':tipo/externo')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Buscar o valor mais recente na API do Banco Central (SGS)',
        description: 'Não persiste nada — devolve o acumulado de 12 meses calculado a partir da série pública do BCB, para revisão antes de salvar.',
    })
    @ApiParam({ name: 'tipo', enum: TipoIndice })
    @ApiResponse({ status: 502, description: 'A API do Banco Central não respondeu ou devolveu dados insuficientes' })
    async buscarExterno(@Param('tipo') tipo: string) {
        return await this.indicesService.buscarValorExterno(this.validarTipo(tipo));
    }

    @Get(':id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Buscar um índice econômico por ID' })
    async buscarPorId(@Param('id', ParseIntPipe) id: number) {
        return await this.indicesService.buscarPorId(id);
    }

    @Post()
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Cadastrar um novo índice econômico (IGPM ou IPCA)',
        description: 'Permitido a USER e ADMIN: o corretor pode registrar um índice atualizado no próprio ato de aplicar um reajuste, sem depender de um ADMIN.',
    })
    @ApiResponse({ status: 201, description: 'Índice cadastrado' })
    @ApiResponse({ status: 409, description: 'Já existe um índice desse tipo para essa data de referência' })
    async criar(@Body() criarIndiceDto: CriarIndiceDto) {
        return await this.indicesService.criar(criarIndiceDto);
    }

    @Patch(':id')
    @Roles('ADMIN')
    @ApiOperation({ summary: 'Editar um índice econômico (só pela tela de gerenciamento)' })
    async atualizar(@Param('id', ParseIntPipe) id: number, @Body() atualizarIndiceDto: AtualizarIndiceDto) {
        return await this.indicesService.atualizar(id, atualizarIndiceDto);
    }

    @Delete(':id')
    @Roles('ADMIN')
    @ApiOperation({ summary: 'Excluir um índice econômico (só pela tela de gerenciamento)' })
    async remover(@Param('id', ParseIntPipe) id: number) {
        return await this.indicesService.remover(id);
    }
}
