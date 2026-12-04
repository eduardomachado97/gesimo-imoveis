import { Module } from '@nestjs/common';
import { GruposController } from './controllers/grupos.controller';
import { GruposService } from './services/grupos.service';
import { ContratosModule } from '../contratos/contratos.module';

//Grupos de imóveis (Beta). O PrismaService vem do DatabaseModule (@Global). ContratosModule: tirar uma loja do
//grupo ou encerrar os contratos do grupo passa pelas regras de contrato (rescisão, status dos imóveis).
@Module({
    imports: [ContratosModule],
    controllers: [GruposController],
    providers: [GruposService],
})
export class GruposModule {}
