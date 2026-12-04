import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GruposService } from '../services/grupos.service';
import { CriarGrupoDto } from '../dto/criar-grupo.dto';
import { AtualizarGrupoDto } from '../dto/atualizar-grupo.dto';
import { EncerrarContratosGrupoDto } from '../dto/encerrar-contratos-grupo.dto';
import { UnificarContratosGrupoDto } from '../dto/unificar-contratos-grupo.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';

@ApiTags('Grupos de imóveis (Beta)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('grupos')
export class GruposController {
    constructor(private readonly gruposService: GruposService) {}

    @Get()
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Listar os grupos com os IDs dos imóveis de cada um' })
    listar() {
        return this.gruposService.listar();
    }

    @Get(':id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Buscar um grupo com os dados completos dos seus imóveis' })
    buscar(@Param('id', ParseIntPipe) id: number) {
        return this.gruposService.buscarPorId(id);
    }

    @Post()
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Criar um grupo (nome e, opcionalmente, imóveis)' })
    criar(@Body() dados: CriarGrupoDto) {
        return this.gruposService.criar(dados);
    }

    @Patch(':id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Alterar o nome e/ou a lista de imóveis do grupo' })
    atualizar(@Param('id', ParseIntPipe) id: number, @Body() dados: AtualizarGrupoDto) {
        return this.gruposService.atualizar(id, dados);
    }

    @Delete(':id')
    @HttpCode(204)
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Apagar o grupo (definitivo). Os imóveis NÃO são apagados',
        description: 'Com ?encerrarContratos=true, os contratos ativos dos imóveis também são encerrados e os imóveis ficam disponíveis. ?dataRescisao=AAAA-MM-DD define o fim real.',
    })
    excluir(
        @Param('id', ParseIntPipe) id: number,
        @Query('encerrarContratos') encerrarContratos?: string,
        @Query('dataRescisao') dataRescisao?: string,
    ) {
        return this.gruposService.excluir(id, {
            encerrarContratos: encerrarContratos === 'true',
            dataRescisao: dataRescisao ? new Date(dataRescisao) : undefined,
        });
    }

    @Post(':id/unificar-contratos')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Unificar contratos duplicados das lojas do grupo num só contrato compartilhado',
        description:
            'O contrato escolhido passa a cobrir as lojas dos duplicados, que recebem a exclusão lógica. Tudo ou nada: exige mesmo locador, ' +
            'mesmo locatário e mesmos proprietários nas lojas.',
    })
    unificarContratos(@Param('id', ParseIntPipe) id: number, @Body() dados: UnificarContratosGrupoDto) {
        return this.gruposService.unificarContratos(id, dados);
    }

    @Post(':id/encerrar-contratos')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Encerrar de uma vez todos os contratos ativos dos imóveis do grupo (eles ficam disponíveis)' })
    encerrarContratos(@Param('id', ParseIntPipe) id: number, @Body() dados: EncerrarContratosGrupoDto) {
        return this.gruposService.encerrarTodosOsContratos(id, dados.dataRescisao);
    }
}
