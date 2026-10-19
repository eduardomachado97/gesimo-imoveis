import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { IndicesController } from './controllers/indices.controller';
import { IndicesService } from './services/indices.service';

//HttpModule é necessário para IndicesService.buscarValorExterno (API pública do Banco Central) — mesmo
//padrão já usado em ImoveisModule para o ViaCEP. PrismaService vem do DatabaseModule, que é global.
@Module({
    imports: [HttpModule],
    controllers: [IndicesController],
    providers: [IndicesService],
    exports: [IndicesService],
})
export class IndicesModule {}
