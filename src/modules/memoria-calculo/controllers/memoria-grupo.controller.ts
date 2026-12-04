import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { MemoriaGrupoService } from '../services/memoria-grupo.service';
import { CriarMemoriaGrupoDto } from '../dto/criar-memoria-grupo.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { UsuarioLogado } from '../../../common/decorators/usuario-logado.decorator';
import type { UsuarioAutenticado } from '../../../common/interfaces/usuario-autenticado.interface';

//Memória de cálculo de um GRUPO de imóveis. Prefixo próprio ("memoria-calculo/grupo") com rotas de mais de um
//segmento, para nunca colidir com "memoria-calculo/:id" do controller por imóvel.
@ApiTags('Memória de Cálculo do Grupo')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('memoria-calculo/grupo')
export class MemoriaGrupoController {
    constructor(private readonly memoriaGrupoService: MemoriaGrupoService) {}

    @Get(':idGrupo/preparacao')
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Dados para montar a tela de geração da memória do grupo',
        description: 'Contratos ativos do grupo (com as lojas de cada um), lojas sem contrato (só para avisar), despesas em aberto e a memória já gerada no mês.',
    })
    @ApiQuery({ name: 'competencia', required: true, example: '2026-12-01' })
    montarPreparacao(@Param('idGrupo', ParseIntPipe) idGrupo: number, @Query('competencia') competencia: string) {
        return this.memoriaGrupoService.montarPreparacao(idGrupo, new Date(competencia));
    }

    @Get(':idGrupo/historico')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Listar as memórias de cálculo já geradas para um grupo' })
    listarPorGrupo(@Param('idGrupo', ParseIntPipe) idGrupo: number) {
        return this.memoriaGrupoService.listarPorGrupo(idGrupo);
    }

    @Post()
    @Roles('USER', 'ADMIN')
    @ApiOperation({
        summary: 'Gerar (ou reutilizar) a memória de cálculo de um grupo num mês',
        description: 'Se já existir memória deste grupo neste mês e "regerar" não for true, devolve a existente sem recalcular.',
    })
    gerar(@Body() dto: CriarMemoriaGrupoDto, @UsuarioLogado() usuario: UsuarioAutenticado) {
        return this.memoriaGrupoService.gerar(dto, usuario.id);
    }

    @Get('documento/:id')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Buscar uma memória de cálculo de grupo já gerada' })
    buscarPorId(@Param('id', ParseIntPipe) id: number) {
        return this.memoriaGrupoService.buscarPorId(id);
    }

    @Get('documento/:id/excel')
    @Roles('USER', 'ADMIN')
    @ApiOperation({ summary: 'Baixar a memória de cálculo do grupo em Excel (.xlsx)' })
    async baixarExcel(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
        const { buffer, nomeArquivo } = await this.memoriaGrupoService.gerarExcel(id);

        //Mesmo cuidado da memória por imóvel: "filename" ASCII de fallback e "filename*" com o nome real em UTF-8
        const nomeArquivoAscii = nomeArquivo.normalize('NFD').replace(/[̀-ͯ]/g, '');
        res.set({
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': `attachment; filename="${nomeArquivoAscii}"; filename*=UTF-8''${encodeURIComponent(nomeArquivo)}`,
        });
        res.send(buffer);
    }
}
