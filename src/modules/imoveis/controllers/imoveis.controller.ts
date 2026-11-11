import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ImoveisService } from '../services/imoveis.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CriarImovelDto } from '../dto/criar-imovel.dto';
import { AtualizarImovelDto  } from '../dto/atualizar-imovel.dto';
import { RemoverPropriedadesLocadorDto } from '../dto/remover-propriedades-locador.dto';

//Etiquetando o controller para o swagger agrupar tudo na aba "Imóveis"
@ApiTags('Imoveis')

//Avisando ao swagger que todas as todas aqui dentro precisam do cateado do JWT
@ApiBearerAuth()

//Blindando o controller inteiro com a nossa segurança configurada anteriormente
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('imoveis')
export class ImoveisController {
    constructor(private readonly imoveisService: ImoveisService) {}

    @Post()
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Cadastrar novo imóvel', description: 'Cadastra um imóvel criando automaticamente seu endereço'})
    @ApiBody({type: CriarImovelDto}) //Aqui eu aviso ao swagger qual é o formato esperado
    @ApiResponse({status: 201, description: 'Imóvel criado com sucesso.'})
    @ApiResponse({status: 400, description: 'Dados inválidos.'})
    async criarImovel(@Body() criarImovelDto: CriarImovelDto){
        return await this.imoveisService.criar(criarImovelDto);
    }

    @Get()
    @Roles('USER', 'ADMIN') //Apenas corretores logados e administradores podem listar os imóveis
    @ApiOperation({
        summary: 'Listar todos os imóveis',
        description:
            'Retorna o catálogo completo de imóveis com seus endereços. Sem "status" informado, esconde os ' +
            'inativados (exclusão lógica); "status=INATIVO" traz só os inativados (tela de reativação do ADMIN).',
    })
    @ApiQuery({name: 'status', required: false, description: 'Filtro opcional por status do imóvel.'})
    @ApiResponse({status: 200, description: 'Lista retornada com sucesso.'})
    @ApiResponse({status: 401, description: 'Token JWT ausente ou inválido'})
    async listarImoveis(@Query('status') status?: string) {
        //Aqui estou delegando a busca para a camada de serviço
        return await this.imoveisService.listarTodos(status)
    }

    //Declarada antes de ':id' para que 'locador' não seja interpretado como ID
    @Get('locador/:idLocador')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Listar imóveis em que o locador é proprietário', description: 'Cada imóvel traz a lista de proprietários com o percentual de participação.'})
    async listarImoveisDoLocador(@Param('idLocador', ParseIntPipe) idLocador: number){
        return await this.imoveisService.listarPorLocador(idLocador);
    }

    //Declarada antes de ':id' pelo mesmo motivo de listarImoveisDoLocador acima. Chamada por
    //api-locador (service-to-service, forwarding o Authorization original do usuário — nunca um
    //token de serviço à parte) antes de inativar/excluir um locador, pra reatribuir representantes
    //de contrato e (só no hard delete) remover a posse — ver ContratosService/reatribuicao-representante.
    @Patch('locador/:idLocador/remover-propriedades')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Remove a posse de um locador excluído (uso interno, chamado por api-locador)',
        description:
            'hard=false (inativação): só reatribui contratos ATIVOS pro proprietário de maior % restante, sem mexer na posse. ' +
            'hard=true (exclusão definitiva): além da reatribuição, remove de fato as linhas de propriedadeimovel desse locador. ' +
            'Lança 400 se algum imóvel ficaria com um contrato ativo sem nenhum proprietário restante.',
    })
    @ApiBody({ type: RemoverPropriedadesLocadorDto })
    @ApiResponse({ status: 200, description: 'Posse/representação ajustadas com sucesso.' })
    @ApiResponse({ status: 400, description: 'Um ou mais imóveis ficariam com um contrato ativo sem representante.' })
    async removerPropriedadesDoLocador(
        @Param('idLocador', ParseIntPipe) idLocador: number,
        @Body() dto: RemoverPropriedadesLocadorDto,
    ) {
        return await this.imoveisService.removerPropriedadesDoLocador(idLocador, dto.hard);
    }

    @Get(':id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Buscar imóvel específico por ID'})
    //O ParseIntPipe transforma a string da URL em um number automaticamente
    async buscarUmImovel(@Param('id', ParseIntPipe) id: number){
        return await this.imoveisService.buscarPorId(id);
    }

    @Get('cep/:cep')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Buscar endereço de um imóvel por CEP'})
    async buscarEnderecoPorCep(@Param('cep') cep: string){
        return await this.imoveisService.buscarEnderecoPorCep(cep);
    }

    @Patch(':id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Atualizar dados de um imóvel'})
    @ApiBody({type: AtualizarImovelDto})
    async atualizarImovel(
        @Param('id', ParseIntPipe) id: number,
        @Body() atualizarImovelDto: AtualizarImovelDto
    ) {
        return await this.imoveisService.atualizar(id, atualizarImovelDto)
    }

    @Delete(':id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({summary: 'Excluir um imóvel do catálogo'})
    async removerImovel(@Param('id', ParseIntPipe) id: number){
        return await this.imoveisService.remover(id);
    }

    @Delete(':id/hard')
    @Roles('ADMIN')
    @ApiOperation({summary: 'Excluir definitivamente um imóvel do catálogo'})
    async removerImovelDefinitivo(@Param('id', ParseIntPipe) id: number){
        return await this.imoveisService.removerDefinitivo(id);
    }

    @Patch(':id/reativar')
    @Roles('ADMIN')
    @ApiOperation({
        summary: 'Reativar imóvel inativado',
        description: 'Reativa um imóvel inativado (exclusão lógica), voltando seu status para DISPONIVEL.',
    })
    async reativarImovel(@Param('id', ParseIntPipe) id: number){
        return await this.imoveisService.reativar(id);
    }
}