import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

// Corpo do endpoint service-to-service chamado por api-locador antes de inativar (hard: false) ou
// excluir definitivamente (hard: true) um locador — ver ImoveisController/ImoveisService.
export class RemoverPropriedadesLocadorDto {
    @ApiProperty({
        example: false,
        description:
            'true = exclusão definitiva do locador (remove de verdade as linhas de propriedadeimovel); ' +
            'false = inativação (soft delete) — a posse atual não muda, só contratos ATIVOS podem ser reatribuídos.',
    })
    @IsBoolean()
    hard: boolean;
}
