import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsNotEmpty } from 'class-validator';

//Correção pontual, não um "editar despesa" completo: existem despesas lançadas antes do campo
//competencia existir (ou com o mês errado por engano), e não havia nenhuma forma de corrigir isso —
//uma despesa PAGA não pode ser excluída e recriada (ver DespesasService.deletarDespesa).
export class AtualizarCompetenciaDto {
    @ApiProperty({ example: '2026-06-01', description: 'Novo mês de referência da despesa' })
    @Type(() => Date)
    @IsDate()
    @IsNotEmpty()
    competencia: Date;
}
